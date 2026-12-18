/** Presentation-only identity hues. Never used for status, accounting or permission decisions. */
export const MILON_APP_HUES: Readonly<Record<string, string>> = Object.freeze({
  "/new-sale": "#265EDD",
  "/sales": "#0B73A7",
  "/inventory": "#19867B",
  "/purchases": "#A96922",
  "/suppliers": "#8160B5",
  "/delivery": "#347895",
  "/cash-register": "#41794D",
  "/debts": "#BC5276",
  "/installments": "#6C58A6",
  "/accounting": "#916830",
  "/account-statements": "#4379B7",
  "/journal": "#607184",
  "/maintenance": "#AF724F",
  "/warranties": "#65843C",
  "/hr": "#906896",
  "/admin": "#59679D",
  "/loyalty": "#B46B81",
  "/reports": "#4073CF",
  "/settings": "#6C757D",
  "/trash": "#7E6076",
  "/support": "#3A8A84",
  "/attendance": "#6E89A6",
});

export function getMilonAppHue(href: string): string | undefined {
  return MILON_APP_HUES[href];
}
