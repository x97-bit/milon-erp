import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { elements, evaluate, namedFunction, parse, ReactTree, variable } from "./fixtures/css/sourceBehavior";

const source = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

describe("login and startup performance contracts", () => {
  const app = source("client/src/App.tsx");
  const landing = source("client/src/pages/Landing.tsx");
  const login = source("client/src/pages/Login.tsx");
  const launcher = source("client/src/pages/StoreAppLauncher.tsx");
  const appLayout = source("client/src/components/AppLayout.tsx");
  const protectedRoute = source("client/src/components/ProtectedRoute.tsx");
  const main = source("client/src/main.tsx");
  const viteConfig = source("vite.config.ts");
  const indexHtml = source("client/index.html");
  const usersRouter = source("server/usersRouter.ts");
  const publicStyles = source("client/src/styles/public-unified.css");

  it("keeps editor-only runtime and export tooling out of production startup", () => {
    expect(viteConfig).toContain('command === "serve" ? [vitePluginManusRuntime()] : []');
    expect(viteConfig).toContain('id.includes("vite/preload-helper")');
    expect(viteConfig).toContain('return "vite-preload"');
    expect(app).toContain('const Login = lazy(() => import("./pages/Login"))');
    expect(app).toContain('import { PreloadableAppLayout as AppLayout } from "@/lib/routeWarming"');
    const warming = source("client/src/lib/routeWarming.ts");
    expect(warming).toContain("PreloadableAppLayout = lazyRoute(() =>");
    expect(warming).toContain('import("../components/AppLayout")');
    expect(warming).not.toContain('from "../components/AppLayout"');
    expect(protectedRoute).toContain("warmProtectedRouteCode(locationRef.current)");
    expect(app).toContain('const SuperAdminLayout = lazy(() => import("./components/SuperAdminLayout")');
    expect(app).not.toContain('from "./components/AppLayout"');
    expect(app).not.toContain('from "./components/SuperAdminLayout"');
  });

  it("keeps the login route lightweight, exposes the form first on mobile, and does not compete with the landing LCP image", () => {
    expect(login).not.toContain('from "framer-motion"');
    expect(login).not.toContain('@/components/ui/checkbox');
    expect(login).not.toContain('@/components/ui/input');
    expect(login).toContain('type="checkbox"');
    expect(publicStyles).toContain("@media (max-width: 1023px)");
    expect(publicStyles).toContain(".milon-public .login-illustration { display: none; }");
    expect(publicStyles).toContain(".milon-public .login-form-section {");
    expect(login).toContain('loading="lazy"');
    expect(login).toContain('fetchPriority="low"');
    expect(login).toContain('void import("@/lib/scanSounds")');
    expect(login).not.toContain("CRITICAL_LAUNCHER_ICONS");
    expect(login).not.toContain("warmCriticalLauncherIcons");
    expect(landing).toContain('<div className="xm-bloom" dir="ltr">');
    const heroImages = (landing.match(/<img\b[\s\S]*?\/>/g) ?? []).filter(image => image.includes('/milon-brand/media/'));
    expect(heroImages).toHaveLength(2);
    const lineup = heroImages.find(image => image.includes('src="/milon-brand/media/1cabb242643af4f1d7238b2d.webp"')) ?? "";
    const fold = heroImages.find(image => image.includes('src="/milon-brand/media/0eb970a16d6054da71008079.webp"')) ?? "";
    expect(lineup).toContain('width={533}');
    expect(lineup).toContain('height={313}');
    expect(fold).toContain('width={711}');
    expect(fold).toContain('height={615}');
    for (const image of [lineup, fold]) {
      expect(image).toContain('loading="eager"');
      expect(image).toContain('decoding="async"');
      expect(image).not.toMatch(/\b(?:sizes|srcSet|srcset)\s*=/);
    }
    expect(fold).toContain('fetchPriority="high"');
    expect(lineup).not.toMatch(/\bfetchPriority\s*=\s*"high"/);
    expect(landing.match(/\bloading\s*=\s*"eager"/g)).toHaveLength(2);
    expect(landing.match(/\bfetchPriority\s*=\s*"high"/g)).toHaveLength(1);
    expect(landing).not.toContain('milon-hero-phone-colors_5ddcbe6e.webp');
    expect(landing).toContain('milon-erp-hero_58fce3cd.webp');
    expect(landing).toContain('loading="lazy"');
  });

  it("warms the destination and hydrates employee permissions without a second gate request", () => {
    expect(login).toContain("function warmStoreWorkspace()");
    expect(login).toContain('import("@/components/AppLayout")');
    expect(login).toContain('import("./StoreAppLauncher")');
    expect(login).toContain("utils.permissions.get.setData(undefined, data.permissions)");
    expect(login).toContain("destinationReady.finally(() => navigateAfterLogin(data))");
    expect(login).not.toMatch(/setTimeout\(\(\) => navigateAfterLogin/);
    expect(usersRouter).toContain('const initialPermissionsPromise = user.role === "user"');
    expect(usersRouter).toContain("const [, , initialPermissions] = await Promise.all([");
    expect(usersRouter).toContain("permissions: initialPermissions");
  });

  it("defers non-critical authenticated chrome and prioritizes only the first launcher row", () => {
    expect(appLayout).toContain('const NotificationBell = lazy(() => import("./NotificationBell")');
    expect(appLayout).toContain("requestIdleCallback");
    expect(appLayout).toContain("showDeferredChrome");
    // Approved v10 replaces vector tiles with native 3D images. Only the first
    // six permission-visible icons are eager; filtering must not eagerly load all.
    expect(launcher).toContain('<LauncherAppIcon href={item.href} icon={item.icon} eager={index < 6} />');
    const icon = source("client/src/components/launcher/LauncherAppIcon.tsx");
    expect(icon).toContain('loading={eager ? "eager" : "lazy"}');
    expect(icon).toContain('decoding="async"');
    expect(icon).toContain('className="launcher-icon-fallback"');
    expect(icon).not.toMatch(/\bfetch\s*\(|setInterval|requestAnimationFrame/);
    expect(launcher).not.toContain('src={item.iconAsset}');
    expect(launcher).toContain('onPointerEnter={() => prefetchRoute(item.href)}');
    expect(launcher).toContain('onFocus={() => prefetchRoute(item.href)}');
    expect(launcher).toContain('onTouchStart={() => prefetchRoute(item.href)}');
    expect(launcher).not.toContain('priority={section.id === "daily" && index < 4}');
  });

  it("uses one accessible loading language and online-only operational requests", () => {
    // Kurdish is now a first-class presentation locale, not an Arabic fallback.
    expect(app).toContain('const label = language === "ckb" ? "Milon بار دەکرێت" : language === "en" ? "Loading Milon" : "جاري تحميل Milon"');
    const parsedApp = parse(app);
    const loader = namedFunction(parsedApp, "PageLoader");
    const storeRoutes = evaluate<string[]>(variable(parsedApp, "STORE_ROUTES"));
    const publicPrefixes = evaluate<string[]>(variable(parsedApp, "PUBLIC_UNDER_STORE_PREFIX"));
    const loadingLabels = { ar: "جاري تحميل Milon", en: "Loading Milon", ckb: "Milon بار دەکرێت" };
    const pendingLabels = { ar: "جاري تجهيز مساحة العمل", en: "Preparing your workspace", ckb: "شوێنی کارەکەت ئامادە دەکرێت" };
    for (const language of ["ar", "en", "ckb"] as const) {
      for (const [path, internal] of [
        ["/login", false], ["/landing", false], ["/attendance/enroll/synthetic", false],
        ["/dashboard", true], ["/inventory/movements", true], ["/super-admin/monitoring", true], ["/agent/dashboard", true],
      ] as const) {
        const reads: string[] = [];
        const render = evaluate<() => unknown>(loader, {
          React: ReactTree, Spinner: "Spinner", useLocation: () => [path],
          PUBLIC_UNDER_STORE_PREFIX: publicPrefixes, STORE_ROUTES: storeRoutes,
          PUBLIC_LANGUAGE_KEY: "synthetic-public-language",
          readWorkspaceLocale: () => { reads.push("workspace"); return language; },
          readPresentationLocale: (key: string) => { reads.push(key); return language; },
        });
        const tree = elements(render());
        expect(reads, `${language} ${path}: exactly one correctly scoped locale read`).toEqual([internal ? "workspace" : "synthetic-public-language"]);
        expect(tree.filter(node => node.props.role === "status")).toHaveLength(1);
        expect(tree[0].props).toMatchObject({ role: "status", "aria-live": "polite", "aria-busy": "true", "aria-label": loadingLabels[language], lang: language, dir: language === "en" ? "ltr" : "rtl" });
        expect(tree.filter(node => node.type === "span").flatMap(node => node.children)).toEqual([loadingLabels[language], "…"]);
        expect(tree.filter(node => node.type === "Spinner")).toHaveLength(1);
        expect(tree.find(node => node.type === "Spinner")?.props).toMatchObject({ className: "xm-transit-spinner", size: 80, "aria-hidden": "true" });
      }
      const renderPending = evaluate<() => unknown>(namedFunction(parse(protectedRoute), "PendingAccess"), {
        React: ReactTree, readWorkspaceLocale: () => language, Spinner: "Spinner",
      });
      const pending = elements(renderPending());
      expect(pending.filter(node => node.type === "Spinner")).toHaveLength(1);
      expect(pending[0].props).toMatchObject({ role: "status", "aria-live": "polite", "aria-busy": "true", "aria-label": pendingLabels[language], lang: language, dir: language === "en" ? "ltr" : "rtl" });
      expect(pending.filter(node => node.type === "span").flatMap(node => node.children)).toEqual([pendingLabels[language]]);
    }
    expect(app).toContain('aria-busy="true" aria-label={label} lang={language}');
    expect(app).toContain('className="xm-access-surface flex min-h-[100dvh]');
    expect(app).toContain('<Spinner className="xm-transit-spinner" size={80} aria-hidden="true" />');
    expect(protectedRoute).toContain('"جاري تجهيز مساحة العمل" : "Preparing your workspace"');
    expect(protectedRoute).toContain('role="status" aria-live="polite" aria-label={label}');
    expect(main).toContain("networkMode: 'online'");
    expect(main).not.toContain("networkMode: 'offlineFirst'");
    expect(indexHtml).not.toContain("family=Inter");
    expect(indexHtml).not.toContain("Cairo:wght@300");
  });
});
