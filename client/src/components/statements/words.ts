export type Lang = "ar" | "ckb" | "en";
export function words(lang: Lang) {
  return (ar: string, en: string, ck: string) =>
    lang === "ckb" ? ck : lang === "en" ? en : ar;
}
