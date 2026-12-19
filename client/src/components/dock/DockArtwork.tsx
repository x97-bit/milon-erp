import React, { type CSSProperties, type ReactNode } from "react";

type DockIllustration = { color: string; art: ReactNode };

/** Artwork only: availability, order and accessible names belong to the dock's
 * already-authorized navigation items, never to this decorative route map. */
const ROUTE_ARTWORK: Record<string, DockIllustration> = {
  "/new-sale": {
    color: "#2D7CFF",
    art: <>
      <path className="xm-art-shade" d="M18 15h25a4 4 0 0 1 4 4v32l-6-3-5 3-6-3-5 3-7-3z" />
      <path className="xm-art-paper" d="M15 11h25a4 4 0 0 1 4 4v31l-6-3-5 3-6-3-5 3-7-3z" />
      <path className="xm-art-line" d="M22 20h15M22 26h11M22 32h7" />
      <circle className="xm-art-shade" cx="44" cy="43" r="13" />
      <circle className="xm-art-paper" cx="44" cy="41" r="12" />
      <path className="xm-art-line" d="M44 35v12M38 41h12" strokeWidth="3.8" />
    </>,
  },
  "/sales": {
    color: "#1F9BFF",
    art: <>
      <rect className="xm-art-shade" x="12" y="14" width="42" height="42" rx="10" />
      <rect className="xm-art-paper" x="11" y="10" width="18" height="18" rx="5" />
      <rect className="xm-art-soft" x="34" y="10" width="18" height="18" rx="5" />
      <rect className="xm-art-soft" x="11" y="33" width="18" height="18" rx="5" />
      <rect className="xm-art-paper" x="34" y="33" width="18" height="18" rx="5" />
      <path className="xm-art-line" d="M17 20h6M43 39v6M40 42h6" strokeWidth="2.8" />
    </>,
  },
  "/inventory": {
    color: "#1FB58B",
    art: <>
      <path className="xm-art-shade" d="m9 23 23-12 23 12v25L32 59 9 47z" />
      <path className="xm-art-paper" d="m9 20 23-11 23 11-23 12z" />
      <path className="xm-art-soft" d="m9 20 23 12v24L9 44z" />
      <path className="xm-art-paper" d="m32 32 23-12v24L32 56z" opacity=".82" />
      <path className="xm-art-line" d="m21 14 23 12v10M17 35l7 4" />
      <path className="xm-art-shade" d="m29 10 6 3-23 11-3-4z" opacity=".35" />
    </>,
  },
  "/purchases": {
    color: "#F08A24",
    art: <>
      <path className="xm-art-shade" d="M16 22h34l4 32H12z" />
      <path className="xm-art-paper" d="M14 21h34l4 30H10z" />
      <path className="xm-art-soft" d="m39 21 9 0 4 30H39z" />
      <path className="xm-art-line" d="M23 24v-7a8 8 0 0 1 16 0v7" strokeWidth="3.6" />
      <circle className="xm-art-shade" cx="31" cy="38" r="7" />
      <path className="xm-art-white-line" d="m28 38 2 2 4-4" />
    </>,
  },
  "/suppliers": {
    color: "#8B5CF6",
    art: <>
      <path className="xm-art-shade" d="M7 21h30v9h13l8 11v9H7z" />
      <rect className="xm-art-paper" x="7" y="17" width="30" height="28" rx="4" />
      <path className="xm-art-soft" d="M37 26h11l10 12v7H37z" />
      <path className="xm-art-shade" d="M41 29h6l6 8H41z" />
      <path className="xm-art-line" d="M13 27h17M13 33h11" opacity=".5" />
      <circle className="xm-art-shade" cx="18" cy="46" r="7" />
      <circle className="xm-art-shade" cx="47" cy="46" r="7" />
      <circle className="xm-art-paper" cx="18" cy="46" r="3" />
      <circle className="xm-art-paper" cx="47" cy="46" r="3" />
    </>,
  },
  "/delivery": {
    color: "#17A2C7",
    art: <>
      <path className="xm-art-soft" d="m8 31 14-5 19 6 15-6v26l-15 5-19-6-14 5z" />
      <path className="xm-art-shade" d="m22 26 19 6v25l-19-6z" />
      <path className="xm-art-white-line" d="m12 45 8-4 11 5 11-8 9 2" strokeDasharray="2 4" opacity=".7" />
      <path className="xm-art-paper" d="M47 22c0 10-14 22-14 22S19 32 19 22a14 14 0 1 1 28 0Z" />
      <circle className="xm-art-shade" cx="33" cy="22" r="5.5" />
    </>,
  },
  "/cash-register": {
    color: "#20AA76",
    art: <>
      <rect className="xm-art-shade" x="9" y="39" width="46" height="15" rx="5" />
      <path className="xm-art-paper" d="M17 26h30l7 13v11H10V39z" />
      <rect className="xm-art-soft" x="19" y="9" width="27" height="15" rx="4" />
      <path className="xm-art-line" d="M32 24v6M19 42h26M23 34h2m6 0h2m6 0h2" />
      <rect className="xm-art-shade" x="24" y="13" width="17" height="6" rx="1.5" />
    </>,
  },
  "/debts": {
    color: "#D46663",
    art: <>
      <path className="xm-art-soft" d="m13 18 28-7a4 4 0 0 1 5 4v13H13z" />
      <rect className="xm-art-shade" x="10" y="24" width="45" height="29" rx="7" />
      <rect className="xm-art-paper" x="8" y="21" width="45" height="29" rx="7" />
      <path className="xm-art-shade" d="M41 30h14v13H41a6.5 6.5 0 0 1 0-13Z" />
      <circle className="xm-art-paper" cx="44" cy="36.5" r="2" />
      <path className="xm-art-line" d="M17 31h13M17 38h8" />
    </>,
  },
  "/installments": {
    color: "#DBA02C",
    art: <>
      <rect className="xm-art-shade" x="12" y="16" width="41" height="40" rx="7" />
      <rect className="xm-art-paper" x="10" y="13" width="41" height="40" rx="7" />
      <path className="xm-art-line" d="M11 25h39M21 10v8M40 10v8" />
      <path className="xm-art-line" d="M19 33h4m8 0h4m-16 8h4" strokeWidth="4" />
      <circle className="xm-art-shade" cx="44" cy="45" r="12" />
      <path className="xm-art-white-line" d="m38 45 4 4 8-9" strokeWidth="3" />
    </>,
  },
  "/accounting": {
    color: "#527DE0",
    art: <>
      <rect className="xm-art-shade" x="15" y="11" width="37" height="47" rx="7" />
      <rect className="xm-art-paper" x="12" y="8" width="37" height="47" rx="7" />
      <rect className="xm-art-shade" x="18" y="15" width="25" height="10" rx="3" />
      <path className="xm-art-line" d="M20 33h2m8 0h2m8 0h1M20 43h2m8 0h2m8-2v5" strokeWidth="4" />
      <path className="xm-art-white-line" d="M33 20h5" strokeWidth="2" />
    </>,
  },
  "/account-statements": {
    color: "#4C9CAA",
    art: <>
      <path className="xm-art-shade" d="M18 11h22l12 12v33H18z" />
      <path className="xm-art-paper" d="M14 8h23l12 12v33H14z" />
      <path className="xm-art-soft" d="M37 8v12h12" />
      <path className="xm-art-line" d="M22 27h18M22 33h12M22 43h5m8 0h5" />
      <path className="xm-art-line" d="M22 19h5" strokeWidth="4" />
    </>,
  },
  "/journal": {
    color: "#9671CD",
    art: <>
      <path className="xm-art-shade" d="M7 17c10-3 17-1 25 4 8-5 16-7 25-4v35c-10-3-17-1-25 3-9-4-16-6-25-3z" />
      <path className="xm-art-paper" d="M7 12c10-3 17-1 25 4v35c-9-5-16-7-25-4z" />
      <path className="xm-art-soft" d="M32 16c8-5 16-7 25-4v35c-10-3-17-1-25 4z" />
      <path className="xm-art-line" d="m14 23 10 3m-10 6 10 3m16-9 10-3m-10 12 10-3" />
    </>,
  },
  "/maintenance": {
    color: "#E68B3B",
    art: <>
      <path className="xm-art-soft" d="m15 10 8 3 2 8 27 27a4 4 0 0 1-6 6L19 27l-8-2-3-8 6 3 5-5z" />
      <path className="xm-art-shade" d="M42 10a12 12 0 0 0-14 15L10 43a7 7 0 0 0 10 10l18-18a12 12 0 0 0 15-14l-8 8-10-3-2-9z" />
      <path className="xm-art-paper" d="M41 8a12 12 0 0 0-14 15L9 41a7 7 0 0 0 10 10l18-18a12 12 0 0 0 15-14l-8 8-10-3-2-9z" />
      <circle className="xm-art-shade" cx="14" cy="46" r="3" />
    </>,
  },
  "/warranties": {
    color: "#428DB7",
    art: <>
      <path className="xm-art-shade" d="m33 10 22 8-3 21c-2 10-19 19-19 19S16 49 14 39l-3-21z" />
      <path className="xm-art-paper" d="m31 7 22 8-3 21c-2 10-19 19-19 19S14 46 12 36L9 15z" />
      <path className="xm-art-soft" d="M31 12v36c5-3 13-9 14-14l2-15z" />
      <path className="xm-art-line" d="m22 30 7 7 12-13" strokeWidth="4" />
    </>,
  },
  "/attendance": {
    color: "#3FA69A",
    art: <>
      <rect className="xm-art-soft" x="9" y="13" width="39" height="39" rx="7" />
      <path className="xm-art-line" d="M10 24h37M19 9v9M38 9v9" />
      <path className="xm-art-line" d="M18 33h2m6 0h2m-10 9h2" strokeWidth="3.5" />
      <circle className="xm-art-shade" cx="42" cy="42" r="16" />
      <circle className="xm-art-paper" cx="42" cy="40" r="14" />
      <path className="xm-art-line" d="M42 31v10l6 3" strokeWidth="3" />
    </>,
  },
  "/hr": {
    color: "#6C85CE",
    art: <>
      <circle className="xm-art-soft" cx="44" cy="22" r="9" />
      <path className="xm-art-soft" d="M33 51V40a11 11 0 0 1 23 0v11z" />
      <circle className="xm-art-shade" cx="25" cy="22" r="11" />
      <path className="xm-art-shade" d="M9 55V43a16 16 0 0 1 32 0v12z" />
      <circle className="xm-art-paper" cx="23" cy="19" r="10" />
      <path className="xm-art-paper" d="M7 51V42a16 16 0 0 1 32 0v9z" />
      <path className="xm-art-line" d="m18 34 5 6 5-6" opacity=".5" />
    </>,
  },
  "/admin": {
    color: "#7E76BE",
    art: <>
      <path className="xm-art-shade" d="M12 24h42v31H12z" />
      <path className="xm-art-paper" d="m6 22 26-15 26 15v4H6zM9 49h46v6H9z" />
      <path className="xm-art-soft" d="M13 28h7v19h-7zm15 0h7v19h-7zm15 0h7v19h-7z" />
      <circle className="xm-art-shade" cx="32" cy="18" r="4" />
      <path className="xm-art-white-line" d="M7 56h50" strokeWidth="3" />
    </>,
  },
  "/loyalty": {
    color: "#D16F9C",
    art: <>
      <path className="xm-art-shade" d="m10 25 29-15 17 30-29 16-9-2-8-14z" />
      <path className="xm-art-paper" d="m7 22 29-15 17 30-29 16-9-2-8-14z" />
      <path className="xm-art-soft" d="m28 11 8-4 17 30-8 4z" />
      <path className="xm-art-shade" d="m29 20 4 6 7-1-4 6 3 7-8-2-5 5-1-8-6-4 8-2z" />
      <circle className="xm-art-shade" cx="15" cy="29" r="2.5" />
    </>,
  },
  "/reports": {
    color: "#5E83DC",
    art: <>
      <rect className="xm-art-shade" x="11" y="13" width="44" height="43" rx="7" />
      <rect className="xm-art-soft" x="8" y="10" width="44" height="43" rx="7" />
      <path className="xm-art-paper" d="M16 34h7v11h-7zm12-9h7v20h-7zm12-8h7v28h-7z" />
      <path className="xm-art-line" d="M15 47h33" strokeWidth="2" />
      <path className="xm-art-white-line" d="m16 26 9-7 8 1 10-8" strokeWidth="2" />
    </>,
  },
  "/settings": {
    color: "#7A8A9F",
    art: <>
      <path className="xm-art-shade" d="m28 10 10 0 2 7 6 3 7-2 5 9-5 5v7l5 5-5 8-7-2-6 3-2 7H28l-2-7-6-3-7 2-5-8 5-5v-7l-5-5 5-9 7 2 6-3z" transform="translate(0 -2)" />
      <path className="xm-art-paper" d="M27 7h10l2 7 6 3 7-2 5 9-5 5v7l5 5-5 8-7-2-6 3-2 7H27l-2-7-6-3-7 2-5-8 5-5v-7l-5-5 5-9 7 2 6-3z" />
      <circle className="xm-art-shade" cx="32" cy="32" r="12" />
      <circle className="xm-art-soft" cx="32" cy="32" r="6" />
    </>,
  },
  "/trash": {
    color: "#8794A5",
    art: <>
      <path className="xm-art-shade" d="M18 23h30l-3 32H21z" />
      <path className="xm-art-paper" d="M15 21h30l-3 31H18z" />
      <path className="xm-art-line" d="M25 28v16M35 28v16" />
      <path className="xm-art-soft" d="M10 16h42v6H10z" />
      <path className="xm-art-white-line" d="M25 15v-4h12v4" strokeWidth="4" />
    </>,
  },
  "/support": {
    color: "#3CA7BC",
    art: <>
      <path className="xm-art-shade" d="M12 18h39v29H29l-10 8v-8h-7z" />
      <path className="xm-art-soft" d="M9 14h41v29H27l-10 8v-8H9z" />
      <path className="xm-art-white-line" d="M18 29v-3a14 14 0 0 1 28 0v7M46 34v5a6 6 0 0 1-6 6h-5" strokeWidth="4" />
      <rect className="xm-art-paper" x="14" y="25" width="8" height="13" rx="4" />
      <rect className="xm-art-paper" x="42" y="25" width="8" height="13" rx="4" />
      <rect className="xm-art-shade" x="29" y="41" width="10" height="6" rx="3" />
    </>,
  },
};

const FALLBACK_ARTWORK: DockIllustration = {
  color: "#6F859F",
  art: <><rect className="xm-art-paper" x="13" y="13" width="38" height="38" rx="11" /><path className="xm-art-line" d="M24 32h16M32 24v16" strokeWidth="3.5" /></>,
};

/** Decorative; the containing link supplies its localized accessible name. */
export function DockArtwork({ href }: { href: string }) {
  const path = href.split(/[?#]/, 1)[0].replace(/\/+$/, "") || "/";
  // The longest matching base also covers authorized detail/deep-link routes.
  const route = Object.keys(ROUTE_ARTWORK)
    .filter(base => path === base || path.startsWith(`${base}/`))
    .sort((a, b) => b.length - a.length)[0];
  const artwork = ROUTE_ARTWORK[route] ?? FALLBACK_ARTWORK;
  return <span className="xm-dock-tile" style={{ "--tile-color": artwork.color } as CSSProperties} aria-hidden="true">
    <svg className="xm-dock-art" viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" focusable="false" aria-hidden="true">
      {artwork.art}
    </svg>
  </span>;
}
