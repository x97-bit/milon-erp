import { readFileSync } from "node:fs";
import path from "node:path";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { usePosPresentation } from "../client/src/components/sales/pos/PosPresentation";
import { loadSorani } from "../client/src/lib/sorani";
import {
  AUTH_STATE_ANONYMOUS,
  AUTH_STATE_HEADER,
  SESSION_ENDED_EXPIRED,
  SESSION_ENDED_REASON_KEY,
  describeQueryFailure,
  isPublicPagePath,
  isSessionExpiredResponse,
} from "../shared/sessionExpiry";

// Mock only React's locale context; exercise the real error presenter, helper,
// and local Sorani catalog without a browser or any application services.
const workspaceLanguage = vi.hoisted(() => ({ useWorkspaceLanguage: vi.fn() }));
vi.mock("@/contexts/WorkspaceLocale", () => workspaceLanguage);

const root = path.resolve(import.meta.dirname, "..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

describe("isSessionExpiredResponse", () => {
  const base = { status: 404, authHeader: "none", openIdAtRequest: "u-1", openIdNow: "u-1" };

  it("treats a masked 404 without a session as an ended session for the same signed-in user", () => {
    expect(isSessionExpiredResponse(base)).toBe(true);
    expect(isSessionExpiredResponse({ ...base, authHeader: " NONE " })).toBe(true);
  });

  it("ignores real 404s, other statuses and responses without the anonymous marker", () => {
    expect(isSessionExpiredResponse({ ...base, authHeader: null })).toBe(false);
    expect(isSessionExpiredResponse({ ...base, authHeader: "" })).toBe(false);
    expect(isSessionExpiredResponse({ ...base, status: 200 })).toBe(false);
    expect(isSessionExpiredResponse({ ...base, status: 401 })).toBe(false);
    expect(isSessionExpiredResponse({ ...base, status: 500 })).toBe(false);
  });

  it("never fires for requests made before login, or finishing after logout or another login", () => {
    expect(isSessionExpiredResponse({ ...base, openIdAtRequest: null })).toBe(false);
    expect(isSessionExpiredResponse({ ...base, openIdAtRequest: null, openIdNow: null })).toBe(false);
    expect(isSessionExpiredResponse({ ...base, openIdNow: null })).toBe(false);
    expect(isSessionExpiredResponse({ ...base, openIdNow: "u-2" })).toBe(false);
  });
});

describe("isPublicPagePath", () => {
  it("keeps visitors on public pages", () => {
    for (const p of ["/", "/landing", "/login", "/register", "/play", "/play/abc", "/warranty/verify",
      "/repair-tracking", "/blog", "/blog/some-post", "/about", "/terms", "/privacy",
      "/agent/login", "/agent/dashboard", "/ref/CODE1", "/404"]) {
      expect(isPublicPagePath(p), p).toBe(true);
    }
  });

  it("treats store and super-admin pages as protected", () => {
    for (const p of ["/dashboard", "/new-sale", "/sales", "/inventory", "/cash-register", "/stats", "/reports",
      "/admin", "/settings", "/super-admin", "/loginx", "/blogger", "/aboutus"]) {
      expect(isPublicPagePath(p), p).toBe(false);
    }
  });
});

describe("describeQueryFailure", () => {
  const fallback = "تعذر التحقق من حالة القاصة؛ أعد المحاولة قبل البيع";

  it("shows the server's Arabic reason for a permission refusal", () => {
    const error = { message: "ليس لديك صلاحية للقيام بهذا الإجراء: إضافة مبيعات", data: { code: "FORBIDDEN", httpStatus: 403 } };
    expect(describeQueryFailure(error, fallback)).toBe(error.message);
  });

  it("explains an unreachable server and a lost connection", () => {
    expect(describeQueryFailure({ message: "x", data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 503 } }, fallback))
      .toContain("الخادم غير متاح مؤقتاً");
    expect(describeQueryFailure({ message: "Failed to fetch" }, fallback)).toContain("انقطع الاتصال بالخادم");
  });

  it("falls back to the caller's message for everything else, never echoing English internals", () => {
    expect(describeQueryFailure(null, fallback)).toBe(fallback);
    expect(describeQueryFailure({ message: "No procedure found on path \"x\"", data: { code: "NOT_FOUND", httpStatus: 404 } }, fallback)).toBe(fallback);
    expect(describeQueryFailure({ message: "Forbidden", data: { code: "FORBIDDEN", httpStatus: 403 } }, fallback)).toBe(fallback);
    expect(describeQueryFailure({ message: "SUBSCRIPTION_EXPIRED", data: { code: "FORBIDDEN", httpStatus: 403 } }, fallback)).toBe(fallback);
    expect(describeQueryFailure({ message: "خطأ داخلي", data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 500 } }, fallback)).toBe(fallback);
  });
});

describe("session-expiry wiring contracts", () => {
  it("server marks anonymous tRPC requests from extracted auth alone, for every path", () => {
    const source = read("server/index.ts");
    expect(source).toContain('from "../shared/sessionExpiry"');
    // Extract the actual callback, not a fixed-width slice or a recreated
    // implementation. Never import index.ts: doing so would start services.
    const file = ts.createSourceFile("index.ts", source, ts.ScriptTarget.Latest, true);
    const contexts: ts.Expression[] = [];
    const visit = (node: ts.Node) => {
      if (ts.isPropertyAssignment(node) && node.name.getText(file) === "createContext") {
        contexts.push(node.initializer);
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
    expect(contexts).toHaveLength(1);
    const ctx = contexts[0].getText(file);
    expect(ctx).toContain("const authUser = extractAuthFromRequest(req);");
    expect(ctx).toContain("if (!authUser) res.setHeader(AUTH_STATE_HEADER, AUTH_STATE_ANONYMOUS);");
    // Customer-directory paths legitimately set cache headers. That must not
    // affect the session marker, including on missing routes and mixed batches.
    const authUser = { openId: "u-1" };
    const extractAuthFromRequest = vi.fn();
    const compiled = ts.transpileModule(`(${ctx})`, {
      compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const createContext = runInNewContext(compiled, {
      extractAuthFromRequest, AUTH_STATE_HEADER, AUTH_STATE_ANONYMOUS,
    });
    for (const user of [null, authUser]) {
      for (const requestPath of ["/", "/auth.login", "/auth.logout", "/sales.list", "/missing.procedure",
        "/customerDirectory.list", "/customerDirectory.missing", "/sales.list,customerDirectory.list",
        "/customerDirectory.list,missing.procedure", "/missing.procedure,sales.list"]) {
        const req = { path: requestPath, url: requestPath, originalUrl: requestPath,
          headers: { cookie: user ? "session=synthetic" : "" } };
        const res = { setHeader: vi.fn(), vary: vi.fn() };
        extractAuthFromRequest.mockReset().mockReturnValue(user);
        const result = createContext({ req, res });
        expect(extractAuthFromRequest, requestPath).toHaveBeenCalledTimes(1);
        expect(extractAuthFromRequest, requestPath).toHaveBeenCalledWith(req);
        expect(result.req).toBe(req);
        expect(result.res).toBe(res);
        expect(result.user).toBe(user);
        expect(res.setHeader.mock.calls.filter(([header]) => header === AUTH_STATE_HEADER), requestPath)
          .toEqual(user ? [] : [[AUTH_STATE_HEADER, AUTH_STATE_ANONYMOUS]]);
      }
    }
    expect(AUTH_STATE_HEADER).toBe("x-milon-auth");
    expect(AUTH_STATE_ANONYMOUS).toBe("none");
  });

  it("the tRPC client checks every response, including the CSRF retry, and redirects once", () => {
    const source = read("client/src/main.tsx");
    expect(source).toContain("const openIdAtRequest = signedInOpenId();");
    expect(source.match(/normalizeTrpcResponse\(watchSessionExpiry\(/g)?.length).toBe(2);
    expect(source).toContain("sessionStorage.setItem(SESSION_ENDED_REASON_KEY, SESSION_ENDED_EXPIRED);");
    expect(source).toContain("if (sessionExpiryHandled) return;");
    expect(source).toContain("if (!isPublicPagePath(window.location.pathname))");
    // Existing cache/session boundaries stay in place.
    expect(source).toContain("queryClient.clear();");
    expect(source).toContain("clearClientSession();");
  });

  it("the login page explains an ended session once and then forgets it", () => {
    const source = read("client/src/pages/Login.tsx");
    expect(source).toContain("const [sessionNotice] = useState(readSessionEndedNotice);");
    expect(source).toContain("sessionStorage.removeItem(SESSION_ENDED_REASON_KEY);");
    expect(source).toContain('data-testid="login-session-notice"');
    expect(source).toContain('role="status"');
    expect(SESSION_ENDED_REASON_KEY).toBe("authEndedReason");
    expect(SESSION_ENDED_EXPIRED).toBe("expired");
  });

  it("till and stock errors on the cashier screen show the real reason with the old text as fallback", async () => {
    const till = read("client/src/components/sales/SalesTillBar.tsx");
    const form = read("client/src/components/SalesForm.tsx");
    const presentation = read("client/src/components/sales/pos/PosPresentation.tsx");
    expect(till).toContain('const { queryFailure } = usePosPresentation();');
    expect(till).toContain('queryFailure(query.error, text("تعذر التحقق من حالة القاصة؛ أعد المحاولة قبل البيع", "Could not verify the till. Retry before selling."))');
    expect(till).toMatch(/if \(query\.isError\) \{\s*return \{ canSell: false, state: "error", message: queryFailure\(query\.error,/);
    expect(form).toContain('queryFailure, searchRows } = usePosPresentation();');
    expect(form).toContain('queryFailure(stockQuery.error, text("تعذر تحميل المخزون.", "Could not load stock."))');
    expect(form).toContain('stockQuery.isError ? (');
    expect(presentation).toContain('import { describeQueryFailure } from "@shared/sessionExpiry";');
    expect(presentation).toMatch(/queryFailure: \(error: unknown, fallback: string\) => \{\s*const result = describeQueryFailure\(error, fallback\);/);
    expect(presentation).toContain('if (language === "ar") return result;');
    expect(presentation).toMatch(/if \(code === "TOO_MANY_REQUESTS"\)[^;]+;\s*return result;/);

    await loadSorani(); // Bundled JSON only; no translation service.
    const permission = { message: "لا تملك صلاحية تنفيذ هذه العملية.", data: { code: "FORBIDDEN", httpStatus: 403 } };
    const rateLimit = { message: "طلبات كثيرة", data: { code: "TOO_MANY_REQUESTS", httpStatus: 429 } };
    const unavailable = { message: "internal gateway details", data: { httpStatus: 503 } };
    const disconnected = { message: "Failed to fetch" };
    for (const locale of ["ar", "en", "ckb"] as const) {
      const language = locale === "en" ? "en" : "ar";
      workspaceLanguage.useWorkspaceLanguage.mockReturnValue({ locale, language, text: (ar: string, en: string) => language === "en" ? en : ar });
      const { queryFailure } = usePosPresentation();
      const expected = {
        ar: [permission.message, rateLimit.message, "الخادم غير متاح مؤقتاً. أعد المحاولة بعد لحظات.", "انقطع الاتصال بالخادم. تحقق من الإنترنت ثم أعد المحاولة."],
        en: ["Access denied by the server. Check your permission before retrying.", "Too many requests. Wait before retrying.", "The server is temporarily unavailable. Try again shortly.", "Connection lost. Check your internet connection before retrying."],
        ckb: ["دەسەڵاتی جێبەجێکردنی ئەم کردارەت نییە.", rateLimit.message, "سێرڤەر بۆ ماوەیەکی کاتی بەردەست نییە. دوای چەند چرکەیەک دووبارە هەوڵ بدەرەوە.", "پەیوەندی بە ڕاژەوە پچڕا. ئینتەرنێتەکەت بپشکنە و دووبارە هەوڵ بدەوە."],
      }[locale];
      const fallbacks = {
        ar: ["تعذر التحقق من حالة القاصة؛ أعد المحاولة قبل البيع", "تعذر تحميل المخزون."],
        en: ["Could not verify the till. Retry before selling.", "Could not load stock."],
        ckb: ["نەتوانرا دۆخی سندووق بپشکنرێت؛ پێش فرۆشتن دووبارە هەوڵ بدەوە", "نەتوانرا کۆگا بار بکرێت."],
      }[locale];
      for (const fallback of fallbacks) {
        [permission, rateLimit, unavailable, disconnected].forEach((error, i) => {
          expect(queryFailure(error, fallback), `${locale}: ${error.message}`).toBe(expected[i]);
        });
        for (const error of [null,
          { message: 'No procedure found on path "x"', data: { code: "NOT_FOUND", httpStatus: 404 } },
          { message: "internal database details", data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 500 } },
          { message: "خطأ داخلي", data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 500 } }]) {
          expect(queryFailure(error, fallback), `${locale}: fallback`).toBe(fallback);
        }
      }
    }
    // Also exercise the presenter's Sorani translation of an untranslated
    // caller fallback, rather than merely preserving an already-localized one.
    expect(usePosPresentation().queryFailure(null, "تعذر تحميل المخزون.")).toBe("نەتوانرا کۆگا بار بکرێت.");
  });

  it("the 12-hour session lifetime is unchanged", () => {
    expect(read("server/auth.ts")).toContain('const JWT_EXPIRY = "12h";');
  });
});
