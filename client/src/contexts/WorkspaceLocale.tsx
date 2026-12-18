import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { isSoraniReady, loadSorani, sorani } from "@/lib/sorani";
import { DisplayLocaleContext } from "@/lib/displayCopy";

/** Keep the legacy dictionary/layout index binary; locale carries the actual language. */
export type WorkspaceLanguage = "ar" | "en";
export type Locale = "ckb" | "ar" | "en";
export const WORKSPACE_LOCALE_KEY = "milon-workspace-locale";
export const WORKSPACE_LOCALE_EVENT = "milon:workspace-locale";
export const SHARED_LOCALE_KEY = "milon-shared-locale";
export const SHARED_LOCALE_EVENT = "milon:shared-locale";

const PERMISSION_LANGUAGE_KEY = "milon-permission-language";
const PERMISSION_LANGUAGE_EVENT = "milon:permission-language";
const AREA_LOCALE_KEYS = [WORKSPACE_LOCALE_KEY, "milon-public-language", PERMISSION_LANGUAGE_KEY];
let sharedSorani = false;
let preferenceRequest = 0;

export function isLocale(value: unknown): value is Locale {
  return value === "ckb" || value === "ar" || value === "en";
}

/** A Kurdish-only override leaves each area's existing Arabic/English preference intact. */
export function readPresentationLocale(key: string, htmlFallback = false): Locale {
  if (typeof window === "undefined") return "ar";
  try {
    if (sharedSorani || window.localStorage.getItem(SHARED_LOCALE_KEY) === "ckb") return "ckb";
    if (AREA_LOCALE_KEYS.some(areaKey => window.localStorage.getItem(areaKey) === "ckb")) return "ckb";
    const stored = window.localStorage.getItem(key);
    if (isLocale(stored)) return stored;
  } catch { /* Storage is optional; the in-memory override still works. */ }
  if (sharedSorani) return "ckb";
  if (htmlFallback && typeof document !== "undefined") {
    const language = document.documentElement.lang.toLowerCase();
    return language === "ckb" || language.startsWith("ckb-") ? "ckb" : language.startsWith("en") ? "en" : "ar";
  }
  return "ar";
}

export function readWorkspaceLocale(): Locale {
  return readPresentationLocale(WORKSPACE_LOCALE_KEY);
}

// Initial store access still indexes its existing Arabic/English dictionary.
export function readWorkspaceLanguage(): WorkspaceLanguage {
  return readWorkspaceLocale() === "en" ? "en" : "ar";
}

/** Shared presentation preference machinery only: never touches business/auth state. */
export function usePresentationLocale(key: string, eventName: string, htmlFallback = false) {
  const [locale, updateLocale] = useState<Locale>(() => {
    const saved = readPresentationLocale(key, htmlFallback);
    return saved === "ckb" && !isSoraniReady() ? "ar" : saved;
  });
  const revision = useRef(0);
  useEffect(() => {
    let active = true;
    const apply = async (next: Locale) => {
      const request = ++revision.current;
      try {
        if (next === "ckb") await loadSorani();
        if (!active || request !== revision.current) return;
        updateLocale(next);
        if (next === "ckb" && !sharedSorani && !htmlFallback) {
          sharedSorani = true;
          try { window.localStorage.setItem(SHARED_LOCALE_KEY, "ckb"); } catch { /* Optional preference. */ }
          window.dispatchEvent(new CustomEvent(SHARED_LOCALE_EVENT, { detail: "ckb" }));
        }
      } catch { /* Keep the current locale if its dictionary could not load. */ }
    };
    const onLocale = (event: Event) => {
      const next = (event as CustomEvent<unknown>).detail;
      if (!isLocale(next)) return;
      // Accept legacy custom events as well as selector changes.
      void apply(next === "ckb" || !sharedSorani ? next : "ckb");
    };
    const onSharedLocale = (event: Event) => {
      const next = (event as CustomEvent<unknown>).detail;
      if (next !== "ckb" && next !== null) return;
      sharedSorani = next === "ckb";
      void apply(readPresentationLocale(key));
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== SHARED_LOCALE_KEY && !AREA_LOCALE_KEYS.includes(event.key)) return;
      if (event.key === SHARED_LOCALE_KEY || event.key === null) sharedSorani = event.newValue === "ckb";
      ++preferenceRequest;
      void apply(readPresentationLocale(key, htmlFallback && event.key !== SHARED_LOCALE_KEY && event.key !== null));
    };
    window.addEventListener(eventName, onLocale);
    window.addEventListener(SHARED_LOCALE_EVENT, onSharedLocale);
    window.addEventListener("storage", onStorage);
    // Covers a preference changed between render and subscribing, without a remount.
    void apply(readPresentationLocale(key, htmlFallback));
    return () => {
      active = false;
      ++revision.current;
      window.removeEventListener(eventName, onLocale);
      window.removeEventListener(SHARED_LOCALE_EVENT, onSharedLocale);
      window.removeEventListener("storage", onStorage);
    };
  }, [key, eventName, htmlFallback]);

  const setLanguage = useCallback(async (next: Locale) => {
    if (!isLocale(next)) return;
    const request = ++preferenceRequest;
    ++revision.current;
    if (next === "ckb") await loadSorani();
    if (request !== preferenceRequest) return;
    const wasShared = sharedSorani || (() => {
      try { return window.localStorage.getItem(SHARED_LOCALE_KEY) === "ckb"; } catch { return false; }
    })();
    sharedSorani = next === "ckb";
    try {
      if (sharedSorani) window.localStorage.setItem(SHARED_LOCALE_KEY, "ckb");
      else {
        window.localStorage.removeItem(SHARED_LOCALE_KEY);
        // Migrate an old explicit Kurdish value without overwriting ar/en preferences.
        for (const areaKey of AREA_LOCALE_KEYS) {
          if (window.localStorage.getItem(areaKey) === "ckb") window.localStorage.setItem(areaKey, "ar");
        }
        window.localStorage.setItem(key, next);
      }
    } catch { /* Optional preference. */ }
    if (sharedSorani || wasShared) {
      window.dispatchEvent(new CustomEvent(SHARED_LOCALE_EVENT, { detail: sharedSorani ? "ckb" : null }));
    }
    // Apply the explicit choice last even when a blocked storage read returned the default.
    updateLocale(next);
    window.dispatchEvent(new CustomEvent(eventName, { detail: next }));
  }, [key, eventName]);
  const language: WorkspaceLanguage = locale === "en" ? "en" : "ar";
  const text = useCallback((arabic: string, english: string) => locale === "ckb" ? sorani(arabic) : locale === "ar" ? arabic : english, [locale]);
  return { locale, language, isRtl: locale !== "en", setLanguage, setLocale: setLanguage, text };
}

type WorkspaceLocaleValue = ReturnType<typeof usePresentationLocale>;
const WorkspaceLocaleContext = createContext<WorkspaceLocaleValue | null>(null);

/** Presentation locale only: no auth, grant, query, money or persisted business state. */
export function WorkspaceLocaleProvider({ children }: { children: ReactNode }) {
  const value = usePresentationLocale(WORKSPACE_LOCALE_KEY, WORKSPACE_LOCALE_EVENT);
  const { locale } = value;
  useEffect(() => {
    const root = document.documentElement;
    const originalLang = root.getAttribute("lang");
    const originalDir = root.getAttribute("dir");
    root.setAttribute("lang", locale);
    root.setAttribute("dir", locale === "en" ? "ltr" : "rtl");
    // Preserve the existing workspace -> permissions Arabic/English bridge.
    if (locale !== "ckb") {
      try { window.localStorage.setItem(PERMISSION_LANGUAGE_KEY, locale); } catch { /* Optional preference. */ }
    }
    window.dispatchEvent(new CustomEvent(PERMISSION_LANGUAGE_EVENT, { detail: locale }));
    return () => {
      if (originalLang === null) root.removeAttribute("lang"); else root.setAttribute("lang", originalLang);
      if (originalDir === null) root.removeAttribute("dir"); else root.setAttribute("dir", originalDir);
    };
  }, [locale]);
  return <WorkspaceLocaleContext.Provider value={value}><DisplayLocaleContext.Provider value={locale}>{children}</DisplayLocaleContext.Provider></WorkspaceLocaleContext.Provider>;
}

/** Standalone components retain their original Arabic fallback. */
export function useWorkspaceLanguage(): WorkspaceLocaleValue {
  const context = useContext(WorkspaceLocaleContext);
  const locale = context?.locale ?? "ar";
  const language: WorkspaceLanguage = locale === "en" ? "en" : "ar";
  const text = useCallback((arabic: string, english: string) => locale === "ckb" ? sorani(arabic) : locale === "ar" ? arabic : english, [locale]);
  const setLanguage = useCallback(async (_next: Locale) => undefined, []);
  const fallback = useMemo(() => ({ locale, language, isRtl: locale !== "en", text, setLanguage, setLocale: setLanguage }), [locale, language, text, setLanguage]);
  return context ?? fallback;
}
