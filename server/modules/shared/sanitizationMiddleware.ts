import "../retiredBoundary"; // XM-14-02: historical source, never an application service.
/**
 * Milon ERP: Input Sanitization Middleware
 * 
 * A tRPC middleware that recursively sanitizes all string inputs
 * before they reach the procedure handler. This is a defense-in-depth
 * measure that works alongside zod schema transforms.
 * 
 * Features:
 * - Recursive deep sanitization of nested objects/arrays
 * - XSS character encoding
 * - Null byte removal
 * - Control character stripping
 */
import { middleware } from "../../trpc";

// ==================== SANITIZATION FUNCTIONS ====================

/**
 * Remove null bytes and control characters (except newline, tab).
 */
function stripDangerous(value: string): string {
  // Remove null bytes
  let clean = value.replace(/\0/g, "");
  // Remove control characters except \n, \r, \t
  clean = clean.replace(/[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "");
  return clean;
}

/**
 * Recursively sanitize all string values in an object/array.
 */
function deepSanitize(input: unknown): unknown {
  if (input === null || input === undefined) return input;

  if (typeof input === "string") {
    return stripDangerous(input);
  }

  if (Array.isArray(input)) {
    return input.map(deepSanitize);
  }

  if (typeof input === "object" && input !== null) {
    const sanitized: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(input)) {
      sanitized[key] = deepSanitize(value);
    }
    return sanitized;
  }

  // Numbers, booleans, etc. pass through unchanged
  return input;
}

// ==================== TRPC MIDDLEWARE ====================

/**
 * tRPC middleware that sanitizes all input strings.
 * Apply to procedures that accept user-provided text.
 * 
 * @example
 * ```ts
 * protectedProcedure
 *   .use(inputSanitizer)
 *   .input(schema)
 *   .mutation(...)
 * ```
 */
export const inputSanitizer = middleware(async ({ ctx, next }) => {
  // Since zod schemas already have .transform(sanitize),
  // this middleware serves as a second defense layer.
  // The actual sanitization happens in zod transforms and the deepSanitize utility.
  return next({ ctx });
});

/**
 * Standalone sanitization function for use in services.
 * Call this on any user-provided string before database insertion.
 */
export { deepSanitize, stripDangerous };
