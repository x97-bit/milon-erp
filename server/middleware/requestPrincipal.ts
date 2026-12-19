import type { NextFunction, Request, Response } from "express";
import { getTrustedClientIp } from "../clientAddress";

/**
 * Who is making an /api request, for traffic budgets only (never for
 * authorization — tRPC procedures still authenticate every call themselves).
 *
 * Staff of one shop share a public IP, and Iraqi mobile carriers put many
 * unrelated customers behind one carrier-grade NAT address. Counting signed-in
 * traffic per IP therefore made one busy shop (or a stranger on the same
 * carrier IP) exhaust the budget of everyone else, and every page then failed.
 * A request that carries a validly signed session is counted per user instead;
 * anonymous traffic is still counted per IP.
 */
export interface RequestPrincipal {
  userId: string;
  storeId: string;
}

const PRINCIPAL = Symbol.for("milon.requestPrincipal");

type PrincipalCarrier = Request & { [PRINCIPAL]?: RequestPrincipal | null };

export function getRequestPrincipal(req: Request): RequestPrincipal | null {
  return (req as PrincipalCarrier)[PRINCIPAL] ?? null;
}

export function setRequestPrincipal(req: Request, principal: RequestPrincipal | null): void {
  (req as PrincipalCarrier)[PRINCIPAL] = principal;
}

/** Requests per minute on /api, per signed-in user or per anonymous client IP. */
export const API_BUDGET_WINDOW_MS = 60 * 1000;
export const API_BUDGET_SIGNED_IN = 600;
export const API_BUDGET_ANONYMOUS = 200;

/**
 * Exact sign-in procedures. They stay reachable when an IP's anonymous budget
 * or an automatic IP block was triggered by someone else on a shared address,
 * because they have their own stricter brute-force limiter (10 failed attempts
 * per 15 minutes per IP) and per-account lockout. Batched paths never match.
 */
const SIGN_IN_PATHS = new Set(["/api/trpc/users.login", "/api/trpc/agent.login"]);

/** Full request pathname, independent of where a middleware is mounted. */
export function requestPathname(req: Request): string {
  const raw = req.originalUrl || req.url || req.path || "";
  const end = raw.indexOf("?");
  return end === -1 ? raw : raw.slice(0, end);
}

export function isSignInPath(path: string): boolean {
  return SIGN_IN_PATHS.has(path);
}

export function isSignInRequest(req: Request): boolean {
  return isSignInPath(requestPathname(req));
}

/** Same client-IP rule as the rest of the server: the header counts only from a trusted proxy peer. */
export function clientIp(req: Request): string {
  return getTrustedClientIp(req);
}

/** Budget bucket: one per signed-in user, otherwise one per client IP. */
export function apiBudgetKey(req: Request): string {
  const principal = getRequestPrincipal(req);
  if (principal) return `user:${principal.storeId}:${principal.userId}`;
  return `ip:${clientIp(req)}`;
}

/**
 * Resolves the principal once per request from the signed session token. The
 * resolver must only verify the token signature (cheap, no database).
 */
export function createRequestPrincipalMiddleware(
  resolve: (req: Request) => { userId?: string | null; storeId?: string | null } | null,
) {
  return function requestPrincipalMiddleware(req: Request, _res: Response, next: NextFunction): void {
    let principal: RequestPrincipal | null = null;
    try {
      const payload = resolve(req);
      if (payload?.userId) {
        principal = { userId: String(payload.userId), storeId: String(payload.storeId ?? "") };
      }
    } catch {
      principal = null;
    }
    setRequestPrincipal(req, principal);
    next();
  };
}
