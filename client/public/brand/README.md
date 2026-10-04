# Milon brand assets

`milon-store-logo.png` is the official Milon logo, stored exactly as supplied (unmodified).
It is the only system logo used by the web app, invoices, print templates, SEO data and Electron.

| File | Purpose |
| --- | --- |
| `milon-store-logo.png` | Official logo (original file) |
| `favicon.ico` | Browser favicon and Windows/Electron icon (16–256 px) |
| `favicon-16.png`, `favicon-32.png`, `favicon-48.png` | PNG favicons |
| `apple-touch-icon.png` | iOS home-screen icon (180 px) |
| `icon-192.png`, `icon-512.png` | PWA manifest icons |

The icon files are resized copies of the original logo only; the design is not altered.
Code must reference these paths through `shared/brand.ts`, never by hard-coded strings.
Each store can still upload its own logo from **Settings**; when none is set, or a retired
system logo is stored, `resolveStoreLogoUrl()` falls back to the official logo.
