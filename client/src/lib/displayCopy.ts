import { createContext, useContext } from "react";
import { sorani, soraniTemplate } from "./sorani";

export const DisplayLocaleContext = createContext<"ar" | "en" | "ckb" | null>(null);

// Older panels contain Arabic-only labels. Keep their existing fallback in other locales.
function original(source: string | TemplateStringsArray, ...values: unknown[]) {
  if (typeof source === "string") return source;
  let result = source[0];
  for (let i = 0; i < values.length; ++i) result += String(values[i]) + source[i + 1];
  return result;
}
function localized(source: string | TemplateStringsArray, ...values: unknown[]) {
  return typeof source === "string" ? sorani(source) : soraniTemplate(source, ...values);
}

export function useDisplayCopy() {
  return useContext(DisplayLocaleContext) === "ckb" ? localized : original;
}

export function useDisplayLocale() {
  return useContext(DisplayLocaleContext);
}
