import { usePresentationLocale, type Locale } from "@/contexts/WorkspaceLocale";

export type PermissionLanguage = "ar" | "en";
export type PermissionLocale = Locale;
export const PERMISSION_LANGUAGE_KEY = "milon-permission-language";
export const PERMISSION_LANGUAGE_EVENT = "milon:permission-language";

/** Presentation only; Kurdish follows the shared preference across login. */
export function usePermissionLanguage() {
  return usePresentationLocale(PERMISSION_LANGUAGE_KEY, PERMISSION_LANGUAGE_EVENT, true);
}
