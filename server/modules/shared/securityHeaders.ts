import "../retiredBoundary"; // XM-14-02: historical source, never an application service.
/**
 * Milon ERP: Enhanced Security Headers
 * 
 * Additional security headers beyond what the existing middleware provides.
 * Adds Content-Security-Policy (CSP) and Cache-Control for sensitive data.
 * 
 * This module supplements the existing additionalSecurityHeaders middleware
 * in server/middleware/security.ts.
 */
import type { Request, Response, NextFunction } from "express";

/**
 * Content Security Policy header for API responses.
 * Prevents XSS by restricting script sources.
 */
export function apiSecurityHeaders(req: Request, res: Response, next: NextFunction): void {
  // Prevent caching of sensitive API responses
  if (req.url.startsWith("/api/")) {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
  }

  // Content-Security-Policy for HTML responses
  if (!req.url.startsWith("/api/")) {
    res.setHeader(
      "Content-Security-Policy",
      [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline' 'unsafe-eval'", // Required for Vite HMR in dev
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' https://fonts.gstatic.com",
        "img-src 'self' data: https: blob:",
        "connect-src 'self' https: wss:",
        "frame-ancestors 'none'",
        "base-uri 'self'",
        "form-action 'self'",
      ].join("; ")
    );
  }

  next();
}

/**
 * CORS configuration for production.
 * Restricts origins to known domains.
 */
export function getProductionCorsOrigins(): string[] {
  return [
    "https://x-states.com",
    "https://www.x-states.com",
    "https://mustafa.manus.space",
  ];
}
