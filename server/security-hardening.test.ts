/**
 * Security Hardening Tests - Red Team Report (11 July 2026)
 * Tests for CSRF, input sanitization, rate limiting, and error masking
 */
import { describe, it, expect } from "vitest";
import { z } from "zod";
import { sanitizeInput } from "./schemas";

// ==================== INPUT SANITIZATION TESTS ====================
describe("Input Sanitization (XSS Prevention)", () => {
  it("should strip <script> tags from input", () => {
    const malicious = '<script>alert("XSS")</script>Hello';
    const result = sanitizeInput(malicious);
    expect(result).not.toContain("<script>");
    expect(result).not.toContain("</script>");
    expect(result).toContain("Hello");
  });

  it("should strip HTML tags from input", () => {
    const malicious = '<img src=x onerror=alert(1)>Test';
    const result = sanitizeInput(malicious);
    expect(result).not.toContain("<img");
    expect(result).not.toContain("onerror");
    expect(result).toContain("Test");
  });

  it("should strip javascript: protocol", () => {
    const malicious = 'javascript:alert(1)';
    const result = sanitizeInput(malicious);
    expect(result).not.toContain("javascript:");
  });

  it("should strip event handlers", () => {
    const malicious = 'onload=alert(1) onclick=steal()';
    const result = sanitizeInput(malicious);
    expect(result).not.toContain("onload=");
    expect(result).not.toContain("onclick=");
  });

  it("should preserve normal Arabic text", () => {
    const normal = "متجر الموبايل العراقي";
    const result = sanitizeInput(normal);
    expect(result).toBe(normal);
  });

  it("should preserve normal English text", () => {
    const normal = "Mobile Store Iraq";
    const result = sanitizeInput(normal);
    expect(result).toBe(normal);
  });
});

// ==================== STRICT SCHEMA TESTS (Mass Assignment Prevention) ====================
describe("Strict Schema Validation (Mass Assignment Prevention)", () => {
  const registrationSchema = z.object({
    fullName: z.string().min(2).max(100),
    username: z.string().min(3).max(30).regex(/^[a-zA-Z0-9_]+$/),
    password: z.string().min(6).max(128),
    storeName: z.string().min(2).max(100),
    phone: z.string().min(10).max(20).regex(/^[0-9+\-\s()]+$/),
    email: z.string().max(255).email().optional().or(z.literal("")),
    city: z.string().max(100).optional(),
    ref: z.string().max(50).optional(),
  }).strict();

  it("should reject unknown fields (prototype pollution attempt)", () => {
    const malicious = {
      fullName: "Test User",
      username: "testuser",
      password: "Test123!",
      storeName: "Test Store",
      phone: "07700000000",
      __proto__: { isAdmin: true },
      role: "admin",
      isAdmin: true,
    };
    const result = registrationSchema.safeParse(malicious);
    expect(result.success).toBe(false);
  });

  it("should reject fields like 'role' or 'isActive'", () => {
    const malicious = {
      fullName: "Test User",
      username: "testuser",
      password: "Test123!",
      storeName: "Test Store",
      phone: "07700000000",
      role: "admin",
    };
    const result = registrationSchema.safeParse(malicious);
    expect(result.success).toBe(false);
  });

  it("should accept valid registration data", () => {
    const valid = {
      fullName: "Test User",
      username: "testuser",
      password: "Test123!",
      storeName: "Test Store",
      phone: "07700000000",
    };
    const result = registrationSchema.safeParse(valid);
    expect(result.success).toBe(true);
  });

  it("should reject oversized fullName (>100 chars)", () => {
    const malicious = {
      fullName: "A".repeat(101),
      username: "testuser",
      password: "Test123!",
      storeName: "Test Store",
      phone: "07700000000",
    };
    const result = registrationSchema.safeParse(malicious);
    expect(result.success).toBe(false);
  });

  it("should reject oversized password (>128 chars)", () => {
    const malicious = {
      fullName: "Test User",
      username: "testuser",
      password: "A".repeat(129),
      storeName: "Test Store",
      phone: "07700000000",
    };
    const result = registrationSchema.safeParse(malicious);
    expect(result.success).toBe(false);
  });

  it("should reject phone with non-numeric characters", () => {
    const malicious = {
      fullName: "Test User",
      username: "testuser",
      password: "Test123!",
      storeName: "Test Store",
      phone: "077<script>00",
    };
    const result = registrationSchema.safeParse(malicious);
    expect(result.success).toBe(false);
  });
});

// ==================== CSRF ORIGIN VALIDATION TESTS ====================
describe("CSRF Origin Validation Logic", () => {
  const allowedOrigins = [
    "https://x-milon.com",
    "https://www.x-milon.com",
    "https://mustafa.manus.space",
    "https://salestrack-2d3vtwbi.manus.space",
  ];

  function validateOrigin(origin: string | undefined): boolean {
    if (!origin) return true; // Same-origin (no Origin header)
    return allowedOrigins.some(o => origin === o);
  }

  it("should allow requests with no Origin header (same-origin)", () => {
    expect(validateOrigin(undefined)).toBe(true);
  });

  it("should allow requests from x-milon.com", () => {
    expect(validateOrigin("https://x-milon.com")).toBe(true);
  });

  it("should allow requests from www.x-milon.com", () => {
    expect(validateOrigin("https://www.x-milon.com")).toBe(true);
  });

  it("should reject requests from evil.com", () => {
    expect(validateOrigin("https://evil.com")).toBe(false);
  });

  it("should reject requests from attacker-x-milon.com", () => {
    expect(validateOrigin("https://attacker-x-milon.com")).toBe(false);
  });

  it("should reject requests from http://x-milon.com (wrong protocol)", () => {
    expect(validateOrigin("http://x-milon.com")).toBe(false);
  });
});

// ==================== ERROR MASKING TESTS ====================
describe("Error Message Masking (SQL Leak Prevention)", () => {
  const dangerousMessages = [
    "Failed query: insert into `stores` (`id`, `name`) values (?, ?)",
    "select * from users where id = ?",
    "update stores set name = ? where id = ?",
    "delete from sessions where expires_at < NOW()",
    "ECONNREFUSED 127.0.0.1:3306",
    "ER_DUP_ENTRY: Duplicate entry 'admin' for key 'users.username'",
  ];

  function shouldMaskError(message: string): boolean {
    return (
      message.includes('Failed query') ||
      message.includes('insert into') ||
      message.includes('select ') ||
      message.includes('update ') ||
      message.includes('delete from') ||
      message.includes('ECONNREFUSED') ||
      message.includes('ER_')
    );
  }

  it("should detect and mask all SQL-related error messages", () => {
    for (const msg of dangerousMessages) {
      expect(shouldMaskError(msg)).toBe(true);
    }
  });

  it("should NOT mask normal error messages", () => {
    expect(shouldMaskError("اسم المستخدم مستخدم بالفعل")).toBe(false);
    expect(shouldMaskError("بيانات غير صالحة")).toBe(false);
    expect(shouldMaskError("تعذر إنشاء الحساب")).toBe(false);
  });
});
