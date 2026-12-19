// @vitest-environment jsdom
import React, { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, readFileSync } from "node:fs";

type Listener = (e?: any) => void;
const fake = vi.hoisted(() => {
  const state: any = { map: null, marker: null, circle: null, tiles: null, fail: false };
  const handlers = () => ({} as Record<string, (e?: any) => void>);
  function layerBase() {
    const l: any = { on: handlers(), onMap: null };
    l.addTo = (m: any) => { l.onMap = m; m.layers.add(l); return l; };
    l.remove = () => { l.onMap?.layers.delete(l); l.onMap = null; return l; };
    return l;
  }
  const leaflet = {
    map(el: HTMLElement, opts: any) {
      if (state.fail) throw new Error("boom");
      const m: any = {
        el, center: opts.center, zoom: opts.zoom, layers: new Set(), on: handlers(), removed: false, invalidated: 0,
        attributionControl: { setPrefix: vi.fn() },
        getBounds: () => ({ contains: () => false }),
        panTo: (c: any) => { m.center = c; },
        setView: (c: any, z: number) => { m.center = c; m.zoom = z; },
        getZoom: () => m.zoom,
        getCenter: () => ({ lat: Array.isArray(m.center) ? m.center[0] : m.center.lat, lng: Array.isArray(m.center) ? m.center[1] : m.center.lng }),
        hasLayer: (l: any) => m.layers.has(l),
        remove: () => { m.removed = true; },
        invalidateSize: () => { m.invalidated += 1; },
      };
      m.onEvt = (name: string, fn: Listener) => { m.on[name] = fn; return m; };
      const api = Object.assign(m, { on: Object.assign((name: string, fn: Listener) => { m._h = m._h ?? {}; m._h[name] = fn; return m; }) });
      state.map = api;
      return api;
    },
    tileLayer(url: string, opts: any) {
      const l = layerBase(); l.url = url; l.opts = opts;
      l.on = (name: string, fn: Listener) => { l._h = l._h ?? {}; l._h[name] = fn; return l; };
      state.tiles = l; return l;
    },
    divIcon(opts: any) { return { opts }; },
    marker(ll: any, opts: any) {
      const l = layerBase(); l.ll = ll; l.opts = opts;
      l.on = (name: string, fn: Listener) => { l._h = l._h ?? {}; l._h[name] = fn; return l; };
      l.getLatLng = () => ({ lat: l.ll[0] ?? l.ll.lat, lng: l.ll[1] ?? l.ll.lng });
      l.setLatLng = (v: any) => { l.ll = v; return l; };
      l.dragging = { enabled: true, enable() { this.enabled = true; }, disable() { this.enabled = false; } };
      state.marker = l; return l;
    },
    circle(ll: any, opts: any) {
      const l = layerBase(); l.ll = ll; l.radius = opts.radius; l.opts = opts;
      l.setLatLng = (v: any) => { l.ll = v; return l; };
      l.setRadius = (r: number) => { l.radius = r; return l; };
      state.circle = l; return l;
    },
  };
  return { state, leaflet };
});
vi.mock("leaflet", () => ({ default: fake.leaflet, ...fake.leaflet }));
vi.mock("leaflet/dist/leaflet.css", () => ({}));
vi.mock("@/components/ui/button", () => ({ Button: ({ children, ...props }: any) => React.createElement("button", props, children) }));
vi.mock("@/components/ui/input", () => ({ Input: (props: any) => React.createElement("input", props) }));
vi.mock("@/components/ui/label", () => ({ Label: ({ children, ...props }: any) => React.createElement("label", props, children) }));
import { OSM_TILE_URL, StoreLocationPicker } from "../client/src/components/attendance/StoreLocationPicker";
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

function Harness({ initial, radius, onSearch }: { initial: { lat: number; lng: number } | null; radius: number; onSearch?: any }) {
  const [point, setPoint] = useState(initial);
  const [r, setR] = useState(radius);
  return React.createElement("div", null,
    React.createElement("output", { id: "chosen" }, point ? `${point.lat},${point.lng}` : "none"),
    React.createElement("button", { id: "grow", type: "button", onClick: () => setR(150) }, "grow"),
    React.createElement(StoreLocationPicker, { point, radiusM: r, onChange: (p: any) => setPoint(p), onUseMyLocation: () => {}, locating: false, onSearch }),
  );
}

async function flush() { for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); }); }
function typeInto(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}
const button = (c: HTMLElement, text: string) => Array.from(c.querySelectorAll("button")).find((b) => b.textContent?.includes(text)) as HTMLButtonElement | undefined;

describe("StoreLocationPicker (owner picks the store location on a Leaflet + OpenStreetMap map)", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  beforeEach(() => { fake.state.fail = false; container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container); });
  afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.clearAllMocks(); });

  it("loads OpenStreetMap tiles with no key, and a tap sets the store point (6 decimals) with pin and fence circle", async () => {
    await act(async () => root.render(React.createElement(Harness, { initial: null, radius: 80 })));
    await flush();
    const s = fake.state;
    expect(s.tiles.url).toBe(OSM_TILE_URL);
    expect(s.tiles.url).not.toMatch(/key=|google/i);
    expect(s.tiles.opts.attribution).toContain("OpenStreetMap");
    expect(s.tiles.onMap).toBe(s.map);
    expect(container.querySelector("#sa-store-map")?.getAttribute("aria-label")).toContain("اضغط على مكان المحل");
    expect(container.querySelector("#sa-store-map")?.getAttribute("dir")).toBe("ltr");
    expect(container.textContent).toContain("اضغط على مكان المحل في الخريطة لوضع الدبوس");
    expect(s.map.hasLayer(s.marker)).toBe(false);
    expect(s.map.hasLayer(s.circle)).toBe(false);
    await act(async () => s.map._h.click({ latlng: { lat: 33.31520049, lng: 44.36609951, wrap() { return this; } } }));
    await flush();
    expect(container.querySelector("#chosen")?.textContent).toBe("33.3152,44.3661");
    expect(s.marker.ll).toEqual([33.3152, 44.3661]);
    expect(s.map.hasLayer(s.marker)).toBe(true);
    expect(s.circle.ll).toEqual([33.3152, 44.3661]);
    expect(s.map.hasLayer(s.circle)).toBe(true);
    expect(s.circle.radius).toBe(80);
    expect(container.textContent).toContain("نصف قطر 80 م");
    await act(async () => (container.querySelector("#grow") as HTMLButtonElement).click());
    await flush();
    expect(s.circle.radius).toBe(150);
    const waze = container.querySelector('a[href^="https://waze.com/ul?ll=33.315200%2C44.366100"]');
    expect(waze?.textContent).toContain("Waze");
  });

  it("dragging the pin moves the store point; an existing point opens zoomed in on the pin", async () => {
    await act(async () => root.render(React.createElement(Harness, { initial: { lat: 33.3152, lng: 44.3661 }, radius: 100 })));
    await flush();
    const s = fake.state;
    expect(s.map.zoom).toBe(18);
    expect(s.marker.opts.draggable).toBe(true);
    s.marker.ll = [33.31601, 44.36702];
    await act(async () => s.marker._h.dragend());
    await flush();
    expect(container.querySelector("#chosen")?.textContent).toBe("33.31601,44.36702");
    expect(button(container, "إظهار الدبوس")).toBeTruthy();
  });

  it("search goes through the server callback, picks the first result, and lets the owner choose another", async () => {
    const onSearch = vi.fn(async () => [
      { label: "ساحة الفارس العربي، الكرخ، بغداد", lat: 33.3152199, lng: 44.3660701 },
      { label: "ساحة الفارس العربي، الكندي، بغداد", lat: 33.31509, lng: 44.36637 },
    ]);
    await act(async () => root.render(React.createElement(Harness, { initial: null, radius: 100, onSearch })));
    await flush();
    await act(async () => typeInto(container.querySelector("#sa-map-search") as HTMLInputElement, "ساحة الفارس العربي"));
    await act(async () => button(container, "بحث")!.click());
    await flush();
    expect(onSearch).toHaveBeenCalledWith("ساحة الفارس العربي", { lat: 33.3152, lng: 44.3661 });
    expect(container.querySelector("#chosen")?.textContent).toBe("33.31522,44.36607");
    expect(container.textContent).toContain("ساحة الفارس العربي، الكرخ، بغداد. تأكد أن الدبوس فوق باب المحل");
    const list = container.querySelector('[aria-label="نتائج البحث"]')!;
    expect(list.querySelectorAll("button").length).toBe(2);
    await act(async () => (list.querySelectorAll("button")[1] as HTMLButtonElement).click());
    await flush();
    expect(container.querySelector("#chosen")?.textContent).toBe("33.31509,44.36637");
    expect(list.querySelectorAll("button")[1].getAttribute("aria-pressed")).toBe("true");
  });

  it("search reports no results and server errors in Arabic without moving the pin", async () => {
    const onSearch = vi.fn()
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new Error("خدمة البحث عن الأماكن غير متاحة الآن. اضغط على مكان المحل في الخريطة أو الصق رابط Waze"))
      .mockRejectedValueOnce(new Error("Failed to fetch"));
    await act(async () => root.render(React.createElement(Harness, { initial: null, radius: 100, onSearch })));
    await flush();
    await act(async () => typeInto(container.querySelector("#sa-map-search") as HTMLInputElement, "مكان غير موجود"));
    await act(async () => button(container, "بحث")!.click());
    await flush();
    expect(container.textContent).toContain("لم أجد هذا المكان");
    await act(async () => button(container, "بحث")!.click());
    await flush();
    expect(container.textContent).toContain("خدمة البحث عن الأماكن غير متاحة الآن");
    await act(async () => button(container, "بحث")!.click());
    await flush();
    expect(container.textContent).toContain("تعذر البحث الآن");
    expect(container.textContent).not.toContain("Failed to fetch");
    expect(container.querySelector("#chosen")?.textContent).toBe("none");
    await act(async () => typeInto(container.querySelector("#sa-map-search") as HTMLInputElement, "33.3152, 44.3661"));
    await act(async () => button(container, "بحث")!.click());
    await flush();
    expect(container.querySelector("#chosen")?.textContent).toBe("33.3152,44.3661");
    expect(onSearch).toHaveBeenCalledTimes(3);
  });

  it("if the map cannot start it explains why, offers retry, and still accepts a pasted Waze link", async () => {
    fake.state.fail = true;
    await act(async () => root.render(React.createElement(Harness, { initial: null, radius: 100 })));
    await flush();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("الصق رابط Waze");
    expect((container.querySelector("details") as HTMLDetailsElement).open).toBe(true);
    const input = container.querySelector("#sa-location-link") as HTMLInputElement;
    await act(async () => typeInto(input, "https://waze.com/ul?ll=33.3152%2C44.3661&navigate=yes"));
    await act(async () => button(container, "استخدام هذا الموقع")!.click());
    expect(container.querySelector("#chosen")?.textContent).toBe("33.3152,44.3661");
    expect(container.textContent).toContain("تم أخذ الموقع من رابط Waze");
    await act(async () => typeInto(input, "https://maps.app.goo.gl/abc"));
    await act(async () => button(container, "استخدام هذا الموقع")!.click());
    expect(container.textContent).toContain("الرابط المختصر لا يحتوي الإحداثيات");
    expect(container.querySelector("#chosen")?.textContent).toBe("33.3152,44.3661");
    fake.state.fail = false;
    await act(async () => button(container, "إعادة تحميل الخريطة")!.click());
    await flush();
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(fake.state.map.hasLayer(fake.state.marker)).toBe(true);
  });

  it("shows a tile warning when OpenStreetMap images do not arrive, while taps keep working", async () => {
    await act(async () => root.render(React.createElement(Harness, { initial: null, radius: 100 })));
    await flush();
    const s = fake.state;
    for (let i = 0; i < 6; i++) await act(async () => s.tiles._h.tileerror());
    expect(container.textContent).toContain("صور الخريطة لا تصل من الإنترنت الآن");
    await act(async () => s.tiles._h.tileload());
    expect(container.textContent).not.toContain("صور الخريطة لا تصل من الإنترنت الآن");
  });

  it("unmount removes the Leaflet map", async () => {
    await act(async () => root.render(React.createElement(Harness, { initial: null, radius: 100 })));
    await flush();
    const m = fake.state.map;
    await act(async () => root.unmount());
    expect(m.removed).toBe(true);
    root = createRoot(container);
  });
});

describe("map picker wiring contracts", () => {
  const panel = readFileSync("client/src/components/hr/HRSmartAttendance.tsx", "utf8");
  const server = readFileSync("server/index.ts", "utf8");
  const picker = readFileSync("client/src/components/attendance/StoreLocationPicker.tsx", "utf8");
  const router = readFileSync("server/attendanceRouter.ts", "utf8");
  it("the owner settings use the picker, search through the server, and still save through the same mutation", () => {
    expect(panel).toContain("<StoreLocationPicker");
    expect(panel).toContain("onChange={pickPoint}");
    expect(panel).toContain("onSearch={searchPlace}");
    expect(panel).toContain("utils.attendance.admin.searchPlace.fetch");
    expect(panel).toMatch(/lat: p\.lat\.toFixed\(6\), lng: p\.lng\.toFixed\(6\)/);
    expect(panel).toContain('id="sa-lat"');
    expect(panel).toContain("saveSettings.mutate(payload)");
  });
  it("the map needs no browser key: Leaflet is lazy-loaded and nothing reads VITE_FRONTEND_FORGE", () => {
    expect(existsSync("client/src/lib/googleMapsLoader.ts")).toBe(false);
    expect(picker).toContain('import("leaflet")');
    // Only a type import at the top (erased at build); the runtime library comes from the lazy import.
    expect(picker).toContain('import type * as Leaflet from "leaflet";');
    expect(picker).not.toMatch(/^import (?!type )[^\n]*from "leaflet";/m);
    expect(picker).not.toContain("VITE_FRONTEND_FORGE");
    expect(picker).not.toContain("google.maps");
  });
  it("search is owner-only and rate limited on the server", () => {
    expect(router).toMatch(/searchPlace: protectedProcedure\.use\(requirePermission\("hrAttendanceManage"\)\)\.use\(placeSearchLimit\)/);
  });
  it("the CSP keeps scripts first-party (no Google script domains, never unsafe-eval) and allows https tiles as images", () => {
    expect(server).not.toContain("maps.googleapis.com");
    expect(server).not.toContain("MAPS_ORIGINS");
    expect(server).not.toContain("'unsafe-eval'");
    expect(server).toContain('imgSrc: ["\'self\'", "data:", "blob:", "https:"]');
    // PDF/print intentionally use a same-origin internal frame in deployed 5e67b4f.
    expect(server).toContain("frameSrc: [\"'self'\"]");
    expect(server).not.toContain("frameSrc: [\"'none'\"]");
    const frameSources = server.match(/frameSrc:\s*\[([^\]]*)\]/)?.[1];
    expect(frameSources).toBe("\"'self'\"");
  });
});
