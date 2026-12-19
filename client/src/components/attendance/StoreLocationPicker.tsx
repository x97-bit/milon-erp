import { Spinner } from "@/components/ui/spinner";
import { useDisplayCopy } from "@/lib/displayCopy";
/**
 * Owner-side store location picker for smart attendance.
 *
 * Map engine: Leaflet (bundled with the app, BSD-2) + OpenStreetMap tiles. There is no API key in
 * the browser and no key-restricted script to download, so the map works on every domain the app
 * is served from (x-milon.com, www, the standby copy). Leaflet is loaded only when this picker
 * mounts (dynamic import), so the HR screen itself stays light.
 * - Click/tap the map or drag the pin to set the store point; the fence circle follows the radius.
 * - Search an area/street/shop through the server (onSearch), or paste a Waze / Google Maps link
 *   or coordinates. Everything except the map tiles keeps working offline.
 * The component never saves: it reports the chosen point through onChange and the parent form saves it.
 */
import React, { useEffect, useRef, useState } from "react";
import type * as Leaflet from "leaflet";
import { Clipboard, Crosshair, ExternalLink, LocateFixed, MapPin, RefreshCw, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { locationLinkMessage, parseLocationLink, roundPoint, type LatLngPoint } from "@/lib/attendance/locationLink";
import { wazeLink } from "@/lib/attendance/format";

/** Baghdad centre: initial view when the store has no point yet. */
const DEFAULT_CENTER: LatLngPoint = { lat: 33.3152, lng: 44.3661 };
const BRAND = "#b65422";
const MAX_ZOOM = 19;
const PIN_ZOOM = 18;
export const OSM_TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const OSM_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>';
const PIN_SVG = `<svg viewBox="0 0 24 24" width="36" height="36" aria-hidden="true" style="filter:drop-shadow(0 3px 4px rgba(17,43,79,.35))"><path fill="${BRAND}" stroke="#fff" stroke-width="1.4" d="M12 2.2c-3.9 0-7 3-7 6.9 0 5.1 7 12.7 7 12.7s7-7.6 7-12.7c0-3.9-3.1-6.9-7-6.9z"/><circle cx="12" cy="9.2" r="2.7" fill="#fff"/></svg>`;

export type PlaceHit = { label: string; lat: number; lng: number };

type Props = {
  point: LatLngPoint | null;
  radiusM: number | null;
  onChange: (p: LatLngPoint, how: "map" | "search" | "link") => void;
  onUseMyLocation: () => void;
  locating: boolean;
  /** Server-side place search (no key in the browser). */
  onSearch?: (query: string, near: LatLngPoint | null) => Promise<PlaceHit[]>;
  disabled?: boolean;
};

type MapState = "loading" | "ready" | "error";
type L = typeof Leaflet;

const ARABIC = /[\u0600-\u06FF]/;
function searchErrorText(e: unknown) {
  const msg = e instanceof Error ? e.message : "";
  return msg && ARABIC.test(msg) ? msg : "تعذر البحث الآن. اضغط على مكان المحل في الخريطة أو الصق رابط Waze";
}

export function StoreLocationPicker({ point, radiusM, onChange, onUseMyLocation, locating, onSearch, disabled }: Props) {
  const uiCopy = useDisplayCopy();
  const containerRef = useRef<HTMLDivElement>(null);
  const libRef = useRef<L | null>(null);
  const mapRef = useRef<Leaflet.Map | null>(null);
  const markerRef = useRef<Leaflet.Marker | null>(null);
  const circleRef = useRef<Leaflet.Circle | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const pointRef = useRef(point);
  pointRef.current = point;
  const radiusRef = useRef(radiusM);
  radiusRef.current = radiusM;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;

  const [state, setState] = useState<MapState>("loading");
  const [attempt, setAttempt] = useState(0);
  const [tilesFailing, setTilesFailing] = useState(false);
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchNote, setSearchNote] = useState("");
  const [hits, setHits] = useState<PlaceHit[]>([]);
  const [chosenHit, setChosenHit] = useState(-1);
  const [paste, setPaste] = useState("");
  const [pasteNote, setPasteNote] = useState<{ ok: boolean; text: string } | null>(null);

  // Create the map once per attempt (Leaflet is bundled; it is only fetched as a lazy chunk).
  useEffect(() => {
    let cancelled = false;
    let resizeObserver: ResizeObserver | null = null;
    setState("loading");
    setTilesFailing(false);
    Promise.all([import("leaflet"), import("leaflet/dist/leaflet.css")])
      .then(([mod]) => {
        if (cancelled || !containerRef.current) return;
        const lib = ((mod as unknown as { default?: L }).default ?? (mod as unknown as L)) as L;
        libRef.current = lib;
        const start = pointRef.current ?? DEFAULT_CENTER;
        const map = lib.map(containerRef.current, {
          center: [start.lat, start.lng],
          zoom: pointRef.current ? PIN_ZOOM : 12,
          maxZoom: MAX_ZOOM,
          zoomControl: true,
          attributionControl: true,
          keyboard: true,
          worldCopyJump: true,
        });
        map.attributionControl?.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener noreferrer">Leaflet</a>');
        let loaded = 0;
        let failed = 0;
        const tiles = lib.tileLayer(OSM_TILE_URL, { maxZoom: MAX_ZOOM, attribution: OSM_ATTRIBUTION });
        tiles.on("tileload", () => { loaded += 1; if (loaded === 1) setTilesFailing(false); });
        tiles.on("tileerror", () => { failed += 1; if (loaded === 0 && failed >= 6) setTilesFailing(true); });
        tiles.addTo(map);
        const icon = lib.divIcon({ className: "milon-store-pin", html: PIN_SVG, iconSize: [36, 36], iconAnchor: [18, 34] });
        const marker = lib.marker([start.lat, start.lng], { draggable: !disabledRef.current, icon, title: uiCopy("موقع المتجر"), alt: "موقع المتجر", keyboard: false, autoPan: true });
        marker.on("dragend", () => {
          const ll = marker.getLatLng();
          onChangeRef.current(roundPoint({ lat: ll.lat, lng: ll.lng }), "map");
        });
        const circle = lib.circle([start.lat, start.lng], {
          radius: radiusRef.current ?? 100, color: BRAND, weight: 2, opacity: 0.9, fillColor: BRAND, fillOpacity: 0.12, interactive: false,
        });
        map.on("click", (e: Leaflet.LeafletMouseEvent) => {
          if (disabledRef.current) return;
          const ll = typeof e.latlng.wrap === "function" ? e.latlng.wrap() : e.latlng;
          onChangeRef.current(roundPoint({ lat: ll.lat, lng: ll.lng }), "map");
        });
        mapRef.current = map;
        markerRef.current = marker;
        circleRef.current = circle;
        // The settings section can open/resize after mount: keep Leaflet's size in sync.
        if (typeof ResizeObserver !== "undefined") {
          resizeObserver = new ResizeObserver(() => map.invalidateSize());
          resizeObserver.observe(containerRef.current);
        }
        setState("ready");
      })
      .catch(() => {
        if (!cancelled) setState("error");
      });
    return () => {
      cancelled = true;
      resizeObserver?.disconnect();
      mapRef.current?.remove();
      mapRef.current = null;
      markerRef.current = null;
      circleRef.current = null;
    };
  }, [attempt]);

  // Keep pin + circle in sync with the form.
  const lat = point?.lat ?? null;
  const lng = point?.lng ?? null;
  useEffect(() => {
    const map = mapRef.current;
    const marker = markerRef.current;
    const circle = circleRef.current;
    if (state !== "ready" || !map || !marker || !circle) return;
    if (lat === null || lng === null) {
      marker.remove();
      circle.remove();
      return;
    }
    marker.setLatLng([lat, lng]);
    circle.setLatLng([lat, lng]);
    if (!map.hasLayer(circle)) circle.addTo(map);
    if (!map.hasLayer(marker)) marker.addTo(map);
    if (!map.getBounds().contains([lat, lng])) map.panTo([lat, lng]);
  }, [state, lat, lng]);

  useEffect(() => {
    if (state === "ready" && circleRef.current && radiusM && radiusM > 0) circleRef.current.setRadius(radiusM);
  }, [state, radiusM]);

  useEffect(() => {
    const marker = markerRef.current as (Leaflet.Marker & { dragging?: { enable(): void; disable(): void } }) | null;
    if (state !== "ready" || !marker?.dragging) return;
    if (disabled) marker.dragging.disable();
    else marker.dragging.enable();
  }, [state, disabled]);

  const focusPoint = (p: LatLngPoint) => {
    const map = mapRef.current;
    if (!map) return;
    map.setView([p.lat, p.lng], Math.max(map.getZoom() ?? 0, PIN_ZOOM));
  };

  const choose = (hit: PlaceHit, index: number) => {
    const p = roundPoint({ lat: hit.lat, lng: hit.lng });
    onChange(p, "search");
    focusPoint(p);
    setChosenHit(index);
    setSearchNote(`${hit.label}. تأكد أن الدبوس فوق باب المحل، وحرّكه إن لزم`);
  };

  const runSearch = async () => {
    const q = query.trim();
    setSearchNote("");
    setHits([]);
    setChosenHit(-1);
    if (q.length < 2) { setSearchNote("اكتب اسم المنطقة أو الشارع أو المحل"); return; }
    const fromLink = parseLocationLink(q);
    if (fromLink.ok) { onChange(fromLink.point, "link"); focusPoint(fromLink.point); setSearchNote("تم وضع الدبوس على الإحداثيات"); return; }
    if (!onSearch) { setSearchNote("البحث غير متاح هنا. اضغط على مكان المحل في الخريطة أو الصق رابط Waze"); return; }
    setSearching(true);
    try {
      const c = mapRef.current?.getCenter();
      const results = await onSearch(q, c ? { lat: c.lat, lng: c.lng } : pointRef.current);
      if (!results.length) { setSearchNote("لم أجد هذا المكان. جرّب اسماً أوضح أو حرّك الخريطة واضغط على موقع المحل"); return; }
      setHits(results);
      choose(results[0], 0);
    } catch (e) {
      setSearchNote(searchErrorText(e));
    } finally {
      setSearching(false);
    }
  };

  const applyPaste = () => {
    const r = parseLocationLink(paste);
    if (!r.ok) { setPasteNote({ ok: false, text: locationLinkMessage(r.reason) }); return; }
    onChange(r.point, "link");
    focusPoint(r.point);
    setPasteNote({ ok: true, text: r.source === "waze" ? "تم أخذ الموقع من رابط Waze" : r.source === "google" ? "تم أخذ الموقع من رابط Google Maps" : "تم وضع الدبوس على الإحداثيات" });
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="min-w-0 flex-1">
          <Label htmlFor="sa-map-search" className="sr-only">{uiCopy("ابحث عن مكان المتجر")}</Label>
          <div className="relative">
            <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <Input
              id="sa-map-search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void runSearch(); } }}
              placeholder={uiCopy("ابحث: المنطقة، الشارع، أو اسم المحل")}
              className="h-11 pr-9"
              disabled={disabled}
              autoComplete="off"
              enterKeyHint="search"
            />
          </div>
        </div>
        <Button type="button" variant="outline" onClick={() => void runSearch()} disabled={disabled || searching} className="h-11 shrink-0 rounded-xl">
          {searching ? <Spinner className="ml-1.5 h-4 w-4" /> : <Search className="ml-1.5 h-4 w-4" />}{uiCopy(" بحث")}</Button>
      </div>
      {searchNote && <p role="status" className="text-xs leading-5 text-gray-600 dark:text-gray-300">{searchNote}</p>}
      {hits.length > 1 && (
        <ul className="grid gap-1.5" aria-label={uiCopy("نتائج البحث")}>
          {hits.map((h, i) => (
            <li key={`${h.lat},${h.lng}`}>
              <button
                type="button"
                onClick={() => choose(h, i)}
                aria-pressed={chosenHit === i}
                className={`flex min-h-10 w-full items-start gap-2 rounded-xl border px-3 py-2 text-right text-xs leading-5 transition-colors ${chosenHit === i ? "border-[#b65422] bg-[#fbf1ea] text-[#112b4f] dark:bg-white/10 dark:text-white" : "border-gray-200 text-gray-700 hover:bg-gray-50 dark:border-white/10 dark:text-gray-200 dark:hover:bg-white/5"}`}
              >
                <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#b65422]" />
                <span className="min-w-0 break-words">{h.label}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="relative isolate overflow-hidden rounded-2xl border border-gray-200 bg-[#f4efe7] dark:border-white/10 dark:bg-white/5">
        <div
          ref={containerRef}
          id="sa-store-map"
          dir="ltr"
          role="application"
          aria-label={uiCopy("خريطة اختيار موقع المتجر. اضغط على مكان المحل أو اسحب الدبوس")}
          className={`z-0 h-[300px] w-full sm:h-[360px] lg:h-[420px] ${state === "error" ? "hidden" : ""}`}
        />
        {state === "loading" && (
          <div className="absolute inset-0 z-[1000] flex items-center justify-center gap-2 text-sm text-gray-600 dark:text-gray-300">
            <Spinner className="h-4 w-4" />{uiCopy(" جاري تحميل الخريطة...")}</div>
        )}
        {state === "error" && (
          <div role="alert" className="flex min-h-[160px] flex-col items-center justify-center gap-3 p-5 text-center text-sm text-gray-700 dark:text-gray-200">
            <MapPin className="h-6 w-6 text-[#b65422]" />
            <p className="max-w-md leading-6">{uiCopy("تعذر تشغيل الخريطة. تحقق من الاتصال ثم أعد المحاولة، أو الصق رابط Waze أو الإحداثيات، أو استخدم موقعك الحالي.")}</p>
            <Button type="button" size="sm" variant="outline" onClick={() => setAttempt((n) => n + 1)} className="rounded-lg">
              <RefreshCw className="ml-1 h-4 w-4" />{uiCopy(" إعادة تحميل الخريطة")}</Button>
          </div>
        )}
        {state === "ready" && point && (
          <button
            type="button"
            onClick={() => focusPoint(point)}
            className="absolute right-2 top-2 z-[1000] inline-flex h-9 items-center gap-1.5 rounded-lg bg-white/95 px-3 text-xs font-semibold text-[#112b4f] shadow-md hover:bg-white"
          >
            <LocateFixed className="h-4 w-4" />{uiCopy(" إظهار الدبوس")}</button>
        )}
        {state === "ready" && tilesFailing && (
          <p role="alert" className="absolute inset-x-2 bottom-8 z-[1000] rounded-lg bg-white/95 px-3 py-2 text-center text-xs leading-5 text-gray-700 shadow-md">{uiCopy("صور الخريطة لا تصل من الإنترنت الآن. ما زال الضغط على الخريطة يعمل، أو الصق رابط Waze بالأسفل.")}</p>
        )}
      </div>

      {state === "ready" && (
        <p className="text-xs leading-5 text-gray-600 dark:text-gray-300">
          {point
            ? uiCopy`اضغط على الخريطة أو اسحب الدبوس لتعديل موقع المتجر. الدائرة هي السياج: نصف قطر ${radiusM ?? "-"} م، وأي بصمة خارجها تُرفض.`
            : uiCopy("اضغط على مكان المحل في الخريطة لوضع الدبوس. كبّر الخريطة حتى ترى الشارع والمبنى بوضوح.")}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" onClick={onUseMyLocation} disabled={disabled || locating} className="h-10 rounded-xl">
          {locating ? <Spinner className="ml-1.5 h-4 w-4" /> : <Crosshair className="ml-1.5 h-4 w-4" />}{uiCopy(" استخدم موقعي الحالي")}</Button>
        {point && (
          <a
            href={wazeLink(point.lat, point.lng)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-gray-200 px-3 text-sm text-[#112b4f] hover:bg-gray-50 dark:border-white/10 dark:text-blue-200 dark:hover:bg-white/5"
          >
            <ExternalLink className="h-4 w-4" />{uiCopy(" فتح الموقع في Waze")}</a>
        )}
      </div>

      <details className="group rounded-xl border border-gray-100 p-3 dark:border-white/10" open={state === "error"}>
        <summary className="cursor-pointer select-none text-sm font-semibold text-[#112b4f] dark:text-blue-200">
          <Clipboard className="ml-1 inline h-4 w-4" />{uiCopy(" لصق رابط Waze أو Google Maps أو إحداثيات")}</summary>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <div className="min-w-0 flex-1">
            <Label htmlFor="sa-location-link" className="sr-only">{uiCopy("رابط الموقع أو الإحداثيات")}</Label>
            <Input
              id="sa-location-link"
              dir="ltr"
              value={paste}
              onChange={(e) => { setPaste(e.target.value); setPasteNote(null); }}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); applyPaste(); } }}
              placeholder="https://waze.com/ul?ll=33.3152,44.3661"
              className="h-11 text-left"
              disabled={disabled}
              autoComplete="off"
            />
          </div>
          <Button type="button" onClick={applyPaste} disabled={disabled} className="h-11 shrink-0 rounded-xl bg-[#112b4f] text-white hover:bg-[#0c213d]">{uiCopy("استخدام هذا الموقع")}</Button>
        </div>
        <p className="mt-2 text-xs leading-5 text-gray-500 dark:text-gray-400">{uiCopy("من Waze: افتح المحل ثم «مشاركة» وانسخ الرابط. من Google Maps: اضغط مطولاً على المحل وانسخ الإحداثيات أو الرابط الكامل.")}</p>
        {pasteNote && (
          <p role="status" className={`mt-1 text-xs leading-5 ${pasteNote.ok ? "text-emerald-700 dark:text-emerald-300" : "text-red-600 dark:text-red-300"}`}>{pasteNote.text}</p>
        )}
      </details>
    </div>
  );
}
