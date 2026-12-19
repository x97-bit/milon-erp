import type { RequestHandler } from "express";
import { PUBLIC_HTML_CACHE_CONTROL } from "./publicHtmlCache";

/** A removed marketing URL must not fall through to an indexable SPA shell. */
export function isRetiredPublicPricingPath(pathname: string): boolean {
  const path = pathname.split(/[?#]/, 1)[0].replace(/\/+$/, "");
  return path === "/pricing";
}

export const RETIRED_PUBLIC_PAGE_HTML = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <meta name="robots" content="noindex, nofollow" />
  <meta name="googlebot" content="noindex, nofollow" />
  <title>الصفحة غير موجودة - Milon</title>
</head>
<body>
  <main>
    <p>Milon ميلون</p>
    <h1>الصفحة غير موجودة</h1>
    <p>هذه الصفحة لم تعد متاحة.</p>
    <a href="/">العودة إلى الصفحة الرئيسية</a>
  </main>
</body>
</html>`;

export const retirePublicPricingPage: RequestHandler = (req, res, next) => {
  if (
    (req.method !== "GET" && req.method !== "HEAD") ||
    !isRetiredPublicPricingPath(req.path)
  ) {
    next();
    return;
  }
  res.setHeader("Cache-Control", PUBLIC_HTML_CACHE_CONTROL);
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.status(410);
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  res.send(RETIRED_PUBLIC_PAGE_HTML);
};
