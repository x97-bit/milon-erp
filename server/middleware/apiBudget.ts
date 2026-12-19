import type { Request } from "express";
import rateLimit from "express-rate-limit";
import { sendApiRejection } from "./apiErrorResponse";
import {
  API_BUDGET_ANONYMOUS,
  API_BUDGET_SIGNED_IN,
  API_BUDGET_WINDOW_MS,
  apiBudgetKey,
  clientIp,
  getRequestPrincipal,
  isSignInRequest,
} from "./requestPrincipal";

export const API_BUDGET_MESSAGE = "طلبات كثيرة خلال دقيقة واحدة. انتظر لحظات ثم أعد المحاولة.";

/**
 * Ceiling for all signed-in traffic from one IP, per minute. Far above a real
 * shop (ten busy staff stay under ~1,000), it only stops one address from
 * multiplying the per-user budget with many accounts.
 */
export const API_SIGNED_IN_IP_CEILING = 3000;

function rejectTooMany(req: Request, res: Parameters<typeof sendApiRejection>[1]): void {
  const resetTime = (req as Request & { rateLimit?: { resetTime?: Date } }).rateLimit?.resetTime;
  const retryAfterSeconds = resetTime ? Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 1000)) : 60;
  sendApiRejection(req, res, {
    status: 429,
    code: "TOO_MANY_REQUESTS",
    message: API_BUDGET_MESSAGE,
    legacyBody: { error: "تم تجاوز الحد المسموح من الطلبات. حاول لاحقاً" },
    retryAfterSeconds,
  });
}

/**
 * API-wide request budget. Static frontend modules never reach it (mounted on
 * /api only). Signed-in users are counted per user: staff of one shop share a
 * public IP and mobile carriers put many customers behind one address, so a
 * per-IP budget let one busy shop, or a stranger on the same carrier IP, make
 * every page fail for everyone else. Anonymous traffic is still counted per IP.
 *
 * Requires the request principal middleware to run first.
 */
export function createApiBudgetLimiter(options: { windowMs?: number; signedIn?: number; anonymous?: number } = {}) {
  const signedIn = options.signedIn ?? API_BUDGET_SIGNED_IN;
  const anonymous = options.anonymous ?? API_BUDGET_ANONYMOUS;
  return rateLimit({
    windowMs: options.windowMs ?? API_BUDGET_WINDOW_MS,
    limit: (req) => (getRequestPrincipal(req as Request) ? signedIn : anonymous),
    standardHeaders: false, // Don't expose rate limit headers
    legacyHeaders: false,
    keyGenerator: (req) => apiBudgetKey(req as Request),
    // Sign-in has its own brute-force limiter; a neighbour exhausting the
    // shared IP's anonymous budget must not stop staff from logging in.
    skip: (req) => !getRequestPrincipal(req as Request) && isSignInRequest(req as Request),
    // Keys are "user:<store>:<user>" or "ip:<CF-Connecting-IP>"; the library's
    // IPv6-subnet check for raw req.ip keys does not apply.
    validate: { keyGeneratorIpFallback: false },
    handler: (req, res) => rejectTooMany(req as Request, res),
  });
}

/** Per-IP ceiling across all signed-in users on that IP. Anonymous traffic skips it (it has its own per-IP budget). */
export function createSignedInIpCeiling(options: { windowMs?: number; limit?: number } = {}) {
  return rateLimit({
    windowMs: options.windowMs ?? API_BUDGET_WINDOW_MS,
    limit: options.limit ?? API_SIGNED_IN_IP_CEILING,
    standardHeaders: false,
    legacyHeaders: false,
    skip: (req) => !getRequestPrincipal(req as Request),
    keyGenerator: (req) => `signed-in-ip:${clientIp(req as Request)}`,
    validate: { keyGeneratorIpFallback: false },
    handler: (req, res) => rejectTooMany(req as Request, res),
  });
}
