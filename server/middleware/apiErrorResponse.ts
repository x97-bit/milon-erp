import type { Request, Response } from "express";

/**
 * Rejections sent by Express middleware (rate limits, IP blocks, request
 * scanning, CSRF) before a request reaches tRPC.
 *
 * The web client talks to /api/trpc with superjson. A plain `{ error: "..." }`
 * body is not a tRPC envelope, so the client throws
 * "Unable to transform response from server" and every page shows that
 * English text instead of the reason. On tRPC paths these helpers send a real
 * tRPC error envelope (same HTTP status) so the Arabic message reaches the
 * page and the error code is machine-readable. Other paths keep their plain
 * JSON body unchanged.
 */

export type ApiRejectionCode =
  | "BAD_REQUEST"
  | "FORBIDDEN"
  | "PAYLOAD_TOO_LARGE"
  | "TOO_MANY_REQUESTS";

// JSON-RPC codes used by @trpc/server for these keys (TRPC_ERROR_CODES_BY_KEY).
const JSONRPC_CODES: Record<ApiRejectionCode, number> = {
  BAD_REQUEST: -32600,
  FORBIDDEN: -32003,
  PAYLOAD_TOO_LARGE: -32013,
  TOO_MANY_REQUESTS: -32029,
};

function requestPath(req: Request): string {
  const url = req.originalUrl || req.url || "";
  return url.split("?", 1)[0];
}

export function isTrpcRequest(req: Request): boolean {
  const path = requestPath(req);
  return path === "/api/trpc" || path.startsWith("/api/trpc/");
}

function trpcProcedurePaths(req: Request): string[] {
  const raw = requestPath(req).slice("/api/trpc".length).replace(/^\/+/, "");
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    decoded = raw;
  }
  const paths = decoded.split(",").map((part) => part.trim()).filter(Boolean);
  return paths.length > 0 ? paths : [""];
}

function isBatchRequest(req: Request): boolean {
  const batch = (req.query as Record<string, unknown> | undefined)?.batch;
  return batch === "1" || batch === "true";
}

/** A superjson-wrapped tRPC error envelope, as @trpc/server would send it. */
export function trpcErrorEnvelope(code: ApiRejectionCode, httpStatus: number, message: string, path: string) {
  return {
    error: {
      json: {
        message,
        code: JSONRPC_CODES[code],
        data: { code, httpStatus, path, stack: null },
      },
    },
  };
}

export function sendApiRejection(
  req: Request,
  res: Response,
  options: {
    status: number;
    code: ApiRejectionCode;
    message: string;
    /** Extra fields kept on the legacy plain-JSON body for non-tRPC callers. */
    legacyBody?: Record<string, unknown>;
    retryAfterSeconds?: number;
  },
): void {
  if (options.retryAfterSeconds && options.retryAfterSeconds > 0) {
    res.setHeader("Retry-After", String(Math.ceil(options.retryAfterSeconds)));
  }
  res.status(options.status);
  if (!isTrpcRequest(req)) {
    res.json(options.legacyBody ?? { error: options.message });
    return;
  }
  const envelopes = trpcProcedurePaths(req).map((path) =>
    trpcErrorEnvelope(options.code, options.status, options.message, path),
  );
  res.json(isBatchRequest(req) ? envelopes : envelopes[0]);
}
