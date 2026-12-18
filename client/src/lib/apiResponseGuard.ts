/**
 * Last line of defence between fetch() and the tRPC client.
 *
 * The tRPC client can only read tRPC envelopes. Any other error body — an
 * HTML 502 page from the hosting edge during a deploy, a proxy timeout, or a
 * plain `{ error }` JSON from an older server build — makes it throw the
 * English "Unable to transform response from server" on every page. Such
 * responses are rewritten here into a tRPC error envelope with a clear Arabic
 * message and the original HTTP status. Valid tRPC responses pass through
 * untouched (only failed responses are inspected).
 */

type ErrorKey = "TOO_MANY_REQUESTS" | "FORBIDDEN" | "BAD_REQUEST" | "PAYLOAD_TOO_LARGE" | "INTERNAL_SERVER_ERROR" | "SERVICE_UNAVAILABLE";

const JSONRPC_CODES: Record<ErrorKey, number> = {
  BAD_REQUEST: -32600,
  FORBIDDEN: -32003,
  PAYLOAD_TOO_LARGE: -32013,
  TOO_MANY_REQUESTS: -32029,
  INTERNAL_SERVER_ERROR: -32603,
  SERVICE_UNAVAILABLE: -32603,
};

export const RATE_LIMITED_MESSAGE = "طلبات كثيرة خلال دقيقة واحدة. انتظر لحظات ثم أعد المحاولة.";
export const SERVER_UNAVAILABLE_MESSAGE = "الخادم غير متاح مؤقتاً. أعد المحاولة بعد لحظات.";
export const SERVER_UNREADABLE_MESSAGE = "تعذر قراءة استجابة الخادم. أعد المحاولة.";

function keyForStatus(status: number): ErrorKey {
  if (status === 429) return "TOO_MANY_REQUESTS";
  if (status === 413) return "PAYLOAD_TOO_LARGE";
  if (status === 400) return "BAD_REQUEST";
  if (status === 401 || status === 403 || status === 419) return "FORBIDDEN";
  if (status === 502 || status === 503 || status === 504) return "SERVICE_UNAVAILABLE";
  return "INTERNAL_SERVER_ERROR";
}

function defaultMessage(key: ErrorKey): string {
  if (key === "TOO_MANY_REQUESTS") return RATE_LIMITED_MESSAGE;
  if (key === "SERVICE_UNAVAILABLE") return SERVER_UNAVAILABLE_MESSAGE;
  return SERVER_UNREADABLE_MESSAGE;
}

function isEnvelope(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  if ("result" in record) return true;
  const error = record.error as Record<string, unknown> | undefined;
  if (!error || typeof error !== "object") return false;
  // superjson-wrapped ({ json: { code } }) or plain ({ code }) tRPC error shape.
  const inner = (error.json && typeof error.json === "object" ? error.json : error) as Record<string, unknown>;
  return typeof inner.code === "number";
}

function isTrpcBody(value: unknown): boolean {
  return Array.isArray(value) ? value.length > 0 && value.every(isEnvelope) : isEnvelope(value);
}

function readableMessage(parsed: unknown, key: ErrorKey): string {
  if (key === "TOO_MANY_REQUESTS" || key === "SERVICE_UNAVAILABLE") return defaultMessage(key);
  if (parsed && typeof parsed === "object") {
    const text = (parsed as Record<string, unknown>).error;
    // Keep a server-supplied Arabic reason (e.g. a security block); never echo HTML or English internals.
    if (typeof text === "string" && /[\u0600-\u06FF]/.test(text) && text.length <= 200) return text;
  }
  return defaultMessage(key);
}

export async function normalizeTrpcResponse(response: Response, procedurePath = ""): Promise<Response> {
  if (response.ok) return response;
  let text = "";
  try {
    text = await response.clone().text();
  } catch {
    text = "";
  }
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  if (isTrpcBody(parsed)) return response;

  const key = keyForStatus(response.status);
  const body = {
    error: {
      json: {
        message: readableMessage(parsed, key),
        code: JSONRPC_CODES[key],
        data: { code: key, httpStatus: response.status, path: procedurePath, stack: null },
      },
    },
  };
  const headers = new Headers({ "content-type": "application/json" });
  const retryAfter = response.headers.get("retry-after");
  if (retryAfter) headers.set("retry-after", retryAfter);
  return new Response(JSON.stringify(body), { status: response.status, statusText: response.statusText, headers });
}

/** Procedure path from a tRPC request URL, for error metadata only. */
export function trpcPathFromUrl(url: string): string {
  const match = /\/api\/trpc\/([^?]*)/.exec(url);
  if (!match) return "";
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

const NO_RETRY_CODES = new Set(["TOO_MANY_REQUESTS"]);

/** Queries retry once, except when the server asked the client to slow down. */
export function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  const code = (error as { data?: { code?: string } } | null)?.data?.code;
  if (code && NO_RETRY_CODES.has(code)) return false;
  return failureCount < 1;
}
