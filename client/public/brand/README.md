# Milon brand assets

`milon-store-logo.png` is the official **MILON STORE – Octopus Edition** artwork, stored exactly as
supplied. It is never edited (a test checks its SHA-256). Every other file here is generated from it by
`scripts/brand/build_brand_assets.py`, which keeps the same drawing, typeface and colours.

| File | Use |
| --- | --- |
| `milon-store-logo.png` | Master artwork (white background). SEO / structured data |
| `milon-store-logo-light.png` | Full logo, transparent, black wordmark. Light surfaces and printed invoices |
| `milon-store-logo-dark.png` | Full logo, transparent, white wordmark. Dark surfaces and the Electron splash |
| `milon-octopus-mark.png` | Octopus symbol only, transparent. Sidebars, headers, footers, small badges |
| `favicon.ico`, `favicon-16/32/48.png` | Browser tab and Electron window/installer icon (symbol) |
| `apple-touch-icon.png`, `icon-192.png`, `icon-512.png` | iOS and PWA icons (symbol on the dark brand tile) |

## Usage rules

- Reference paths only through `shared/brand.ts`; never hard-code them.
- In React use `<BrandLogo />` from `client/src/components/BrandLogo.tsx`:
  - `<BrandLogo />` uses the full logo and picks light/dark from the active theme.
  - `<BrandLogo tone="dark" />` / `tone="light"` is for surfaces whose colour never changes.
  - `<BrandLogo variant="mark" />` shows the octopus symbol for anything under ~120 px.
  - `<BrandTile />` shows the symbol on the dark brand tile (sidebar avatar).
- Each store can still upload its own logo from **Settings** for invoices. When none is set, or a retired
  system logo is stored, `resolveStoreLogoUrl()` falls back to `milon-store-logo-light.png`.

## Regenerating

```bash
python3 scripts/brand/build_brand_assets.py   # needs pillow, numpy, scipy
```
