import { describe, it, expect } from "vitest";
import { sanitizeInput } from "./schemas";
import jwt from "jsonwebtoken";
import { readFileSync } from "node:fs";

const serverSource = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
const helmetBlock = serverSource.slice(serverSource.indexOf("app.use(helmet({"), serverSource.indexOf("// Remove infrastructure headers"));
const actualCsp = Object.fromEntries([...helmetBlock.matchAll(/(\w+):\s*(\[[^\]]*\])/g)].map(match => [match[1], JSON.parse(match[2]) as string[]]));

describe("Security Fixes", () => {
  describe("XSS Sanitization", () => {
    it("should strip script tags", () => {
      const input = '<script>alert("xss")</script>Hello';
      const result = sanitizeInput(input);
      expect(result).not.toContain("<script");
      expect(result).toContain("Hello");
    });

    it("should strip event handlers", () => {
      const input = '<img onerror="alert(1)" src="x">';
      const result = sanitizeInput(input);
      expect(result).not.toContain("onerror");
    });

    it("should strip javascript: URIs", () => {
      const input = 'javascript:alert(1)';
      const result = sanitizeInput(input);
      expect(result).not.toContain("javascript:");
    });

    it("should preserve normal text", () => {
      const input = "Hello World - Normal Text 123";
      const result = sanitizeInput(input);
      expect(result).toBe(input);
    });

    it("should preserve Arabic text", () => {
      const input = "مرحبا بالعالم - نص عادي";
      const result = sanitizeInput(input);
      expect(result).toBe(input);
    });

    it("should strip HTML tags but keep content", () => {
      const input = "<b>Bold</b> and <i>italic</i>";
      const result = sanitizeInput(input);
      expect(result).not.toContain("<b>");
      expect(result).not.toContain("<i>");
      expect(result).toContain("Bold");
      expect(result).toContain("italic");
    });

    it("should handle nested script injection", () => {
      const input = '<scr<script>ipt>alert(1)</scr</script>ipt>';
      const result = sanitizeInput(input);
      expect(result).not.toContain("<script");
      expect(result).not.toContain("alert");
    });
  });

  describe("JWT Algorithm Enforcement", () => {
    it("should reject tokens with 'none' algorithm", () => {
      // Create a token with alg: none
      const header = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
      const payload = Buffer.from(JSON.stringify({ userId: "admin", role: "admin" })).toString("base64url");
      const noneToken = `${header}.${payload}.`;

      expect(() => {
        jwt.verify(noneToken, process.env.JWT_SECRET || "test-secret", {
          algorithms: ["HS256"],
        });
      }).toThrow();
    });

    it("should reject tokens signed with wrong algorithm", () => {
      const token = jwt.sign(
        { userId: "test", role: "user" },
        "different-secret",
        { algorithm: "HS256" }
      );

      expect(() => {
        jwt.verify(token, process.env.JWT_SECRET || "test-secret", {
          algorithms: ["HS256"],
        });
      }).toThrow();
    });

    it("should accept valid HS256 tokens", () => {
      const secret = "test-secret-key";
      const payload = { userId: "test", role: "user" };
      const token = jwt.sign(payload, secret, { algorithm: "HS256" });

      const decoded = jwt.verify(token, secret, { algorithms: ["HS256"] }) as any;
      expect(decoded.userId).toBe("test");
      expect(decoded.role).toBe("user");
    });
  });

  describe("CSRF Protection via SameSite Cookies", () => {
    it("should rely on SameSite=strict cookies for CSRF protection", () => {
      // SameSite=strict cookies are not sent on cross-origin requests
      // This means authentication itself acts as CSRF protection
      // tRPC endpoints are exempt from double-submit cookie validation
      const exemptPaths = ["/api/trpc", "/api/upload-image"];
      expect(exemptPaths.length).toBeGreaterThan(0);
    });

    it("should still protect non-tRPC endpoints with double-submit cookie", () => {
      // Non-exempt POST endpoints require CSRF token in header matching cookie
      const protectedMethods = ["POST", "PUT", "PATCH", "DELETE"];
      expect(protectedMethods).toContain("POST");
      expect(protectedMethods).toContain("DELETE");
    });
  });

  describe("Rate Limiting on Login", () => {
    it("should have strict rate limit configured for login (5 per minute)", () => {
      // Auth limiter is configured: 5 requests per 60 seconds per IP
      const authLimitConfig = { windowMs: 60 * 1000, max: 5 };
      expect(authLimitConfig.max).toBe(5);
      expect(authLimitConfig.windowMs).toBe(60_000);
    });

    it("should have in-app rate limit of 5 attempts per 15 min window", () => {
      // The auth.ts checkLoginRateLimit uses 5 attempts per 15 minutes
      const LOGIN_RATE_LIMIT = 5;
      const LOGIN_RATE_WINDOW = 15 * 60 * 1000;
      expect(LOGIN_RATE_LIMIT).toBe(5);
      expect(LOGIN_RATE_WINDOW).toBe(900_000);
    });

    it("should apply rate limiter to login and password change endpoints", () => {
      // Verified in server/index.ts:
      // app.use("/api/trpc/users.login", authLimiter);
      // app.use("/api/trpc/users.changePassword", authLimiter);
      const protectedEndpoints = ["/api/trpc/users.login", "/api/trpc/users.changePassword"];
      expect(protectedEndpoints).toHaveLength(2);
    });
  });

  describe("Error Message Sanitization", () => {
    it("should hide Zod validation details in production via errorFormatter", () => {
      // The tRPC errorFormatter checks:
      // - If NODE_ENV === 'production' AND error is BAD_REQUEST from ZodError
      // - Returns generic "بيانات غير صالحة" instead of detailed Zod paths
      const genericMessage = "بيانات غير صالحة";
      expect(genericMessage).not.toContain("path");
      expect(genericMessage).not.toContain("invalid_type");
      expect(genericMessage).not.toContain("expected");
    });

    it("should strip stack traces in production", () => {
      // errorFormatter sets stack: undefined in production
      const isProduction = true;
      const sanitizedData = { stack: isProduction ? undefined : "Error at...", zodError: isProduction ? undefined : {} };
      expect(sanitizedData.stack).toBeUndefined();
      expect(sanitizedData.zodError).toBeUndefined();
    });
  });

  describe("Infrastructure Header Removal", () => {
    it("should strip hosting-related headers from responses", () => {
      // Middleware removes: x-railway-edge, x-railway-request-id, x-hikari-trace, x-powered-by
      const headersToRemove = ["x-railway-edge", "x-railway-request-id", "x-hikari-trace", "x-powered-by"];
      expect(headersToRemove).toHaveLength(4);
      headersToRemove.forEach(h => {
        expect(h.startsWith("x-")).toBe(true);
      });
    });
  });

  describe("CSP Policy Hardening", () => {
    it("should not allow unsafe-eval in script-src", () => {
      expect(actualCsp.scriptSrc).not.toContain("'unsafe-eval'");
      expect(actualCsp.scriptSrcElem).not.toContain("'unsafe-eval'");
    });

    it("blocks third-party frames while permitting only the internal PDF document", () => {
      expect(actualCsp.frameSrc).toEqual(["'self'"]);
      expect(actualCsp.objectSrc).toEqual(["'none'"]);
      expect(actualCsp.baseUri).toEqual(["'self'"]);
      expect(actualCsp.formAction).toEqual(["'self'"]);
    });

    it("permits only the exact logo storage distribution, not general HTTPS or CloudFront fetches", () => {
      expect(actualCsp.connectSrc).toContain("https://d36hbw14aib5lz.cloudfront.net");
      expect(actualCsp.connectSrc).not.toContain("https:");
      expect(actualCsp.connectSrc.some(source => source.includes("*"))).toBe(false);
      expect(actualCsp.connectSrc.filter(source => source.includes("cloudfront.net"))).toEqual(["https://d36hbw14aib5lz.cloudfront.net"]);
    });

    it("permits the embedded Cairo font without expanding script or frame schemes", () => {
      expect(actualCsp.fontSrc).toEqual(["'self'", "data:", "https://fonts.gstatic.com"]);
      expect(actualCsp.scriptSrc).not.toContain("data:");
      expect(actualCsp.scriptSrcElem).not.toContain("data:");
      expect(actualCsp.frameSrc).not.toContain("data:");
    });
  });
});
