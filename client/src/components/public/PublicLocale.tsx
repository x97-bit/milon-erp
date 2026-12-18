import { createContext, useContext, useEffect, type ReactNode } from "react";
import { DirectionProvider } from "@radix-ui/react-direction";
import { usePresentationLocale, type Locale } from "@/contexts/WorkspaceLocale";
import { DisplayLocaleContext } from "@/lib/displayCopy";

/** Binary layout/dictionary base remains backwards compatible. */
export type PublicLanguage = "ar" | "en";
export type PublicLocale = Locale;
export const PUBLIC_LANGUAGE_KEY = "milon-public-language";
export const PUBLIC_LANGUAGE_EVENT = "milon:public-language";
const PublicLocaleContext = createContext<ReturnType<typeof usePresentationLocale> | null>(null);

export function PublicLocaleProvider({ children }: { children: ReactNode }) {
  const value = usePresentationLocale(PUBLIC_LANGUAGE_KEY, PUBLIC_LANGUAGE_EVENT);
  const { locale, isRtl } = value;
  useEffect(() => {
    const root = document.documentElement;
    const previousLang = root.getAttribute("lang");
    const previousDir = root.getAttribute("dir");
    root.lang = locale;
    root.dir = locale === "en" ? "ltr" : "rtl";
    return () => {
      if (previousLang === null) root.removeAttribute("lang"); else root.setAttribute("lang", previousLang);
      if (previousDir === null) root.removeAttribute("dir"); else root.setAttribute("dir", previousDir);
    };
  }, [locale]);
  return (
    <PublicLocaleContext.Provider value={value}>
      <DirectionProvider dir={isRtl ? "rtl" : "ltr"}><DisplayLocaleContext.Provider value={locale}>{children}</DisplayLocaleContext.Provider></DirectionProvider>
    </PublicLocaleContext.Provider>
  );
}

export function usePublicLocale() {
  const context = useContext(PublicLocaleContext);
  if (!context) throw new Error("Public locale requires PublicShell");
  return context;
}
