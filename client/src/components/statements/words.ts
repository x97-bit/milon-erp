export type Lang = "ar" | "ckb" | "en";
export function words(lang: Lang) {
  return (ar: string, en: string, ck: string) =>
    lang === "ckb" ? ck : lang === "en" ? en : ar;
}

/** Display dates with English digits without parsing, shifting time zones or inventing dates. */
export function englishStatementDate(value: string): string {
  return value.replace(/[٠-٩۰-۹]/g, digit => String(digit.charCodeAt(0) - (digit <= "٩" ? 0x0660 : 0x06f0)));
}
