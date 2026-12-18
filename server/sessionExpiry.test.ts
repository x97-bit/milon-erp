import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  AUTH_STATE_ANONYMOUS,
  AUTH_STATE_HEADER,
  SESSION_ENDED_EXPIRED,
  SESSION_ENDED_REASON_KEY,
  describeQueryFailure,
  isPublicPagePath,
  isSessionExpiredResponse,
} from "../shared/sessionExpiry";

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
  it("server marks anonymous tRPC requests from the cookie alone, for every path", () => {
    const source = read("server/index.ts");
    expect(source).toContain('from "../shared/sessionExpiry"');
    const ctx = source.slice(source.indexOf("createContext: ({ req, res })"), source.indexOf("createContext: ({ req, res })") + 900);
    expect(ctx).toContain("const authUser = extractAuthFromRequest(req);");
    expect(ctx).toContain("if (!authUser) res.setHeader(AUTH_STATE_HEADER, AUTH_STATE_ANONYMOUS);");
    // No path-dependent condition: the header must not reveal which routes exist.
    expect(ctx.slice(0, ctx.indexOf("return {"))).not.toMatch(/req\.(path|url|originalUrl)/);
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

  it("till and stock errors on the cashier screen show the real reason with the old text as fallback", () => {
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
    expect(presentation).toMatch(/queryFailure: \(error: unknown, fallback: string\) => \{\s*const result = describeQueryFailure\(error, fallback\);\s*if \(language === "ar"\) return result;/);
    expect(presentation).toMatch(/if \(code === "TOO_MANY_REQUESTS"\)[^;]+;\s*return result;/);
  });

  it("the 12-hour session lifetime is unchanged", () => {
    expect(read("server/auth.ts")).toContain('const JWT_EXPIRY = "12h";');
  });
});
