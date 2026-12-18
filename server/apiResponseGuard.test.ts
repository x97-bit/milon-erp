import { createTRPCClient, httpLink, TRPCClientError } from "@trpc/client";
import { initTRPC } from "@trpc/server";
import type { Request, Response as ExpressResponse } from "express";
import superjson from "superjson";
import { describe, expect, it } from "vitest";
import {
  RATE_LIMITED_MESSAGE,
  SERVER_UNAVAILABLE_MESSAGE,
  normalizeTrpcResponse,
  shouldRetryQuery,
  trpcPathFromUrl,
} from "../client/src/lib/apiResponseGuard";
import { isTrpcRequest, sendApiRejection } from "./middleware/apiErrorResponse";

const t = initTRPC.create({ transformer: superjson });
const router = t.router({ list: t.procedure.query(() => [1, 2, 3]) });
type TestRouter = typeof router;

/** Real tRPC client whose network always answers with the given response. */
function clientAnswering(make: () => globalThis.Response) {
  return createTRPCClient<TestRouter>({
    links: [
      httpLink({
        url: "http://milon.test/api/trpc",
        transformer: superjson,
        fetch: async (url) => normalizeTrpcResponse(make(), trpcPathFromUrl(String(url))),
      }),
    ],
  });
}

async function failure(promise: Promise<unknown>) {
  return promise.then(
    () => {
      throw new Error("expected the query to fail");
    },
    (error: unknown) => error as TRPCClientError<TestRouter>,
  );
}

describe("client API response guard", () => {
  it("turns an edge HTML 502 page into a readable Arabic error instead of the transform error", async () => {
    const api = clientAnswering(() => new Response("<html><body>502 Bad Gateway</body></html>", { status: 502, headers: { "content-type": "text/html" } }));
    const error = await failure(api.list.query());
    expect(error).toBeInstanceOf(TRPCClientError);
    expect(error.message).toBe(SERVER_UNAVAILABLE_MESSAGE);
    expect(error.message).not.toContain("Unable to transform");
    expect(error.data?.httpStatus).toBe(502);
    expect(error.data?.path).toBe("list");
  });

  it("turns an older server's plain { error } 429 into a rate-limit error that is not retried", async () => {
    const api = clientAnswering(() => new Response(JSON.stringify({ error: "تم تجاوز الحد المسموح من الطلبات. حاول لاحقاً" }), { status: 429, headers: { "content-type": "application/json", "retry-after": "42" } }));
    const error = await failure(api.list.query());
    expect(error.message).toBe(RATE_LIMITED_MESSAGE);
    expect(error.data?.code).toBe("TOO_MANY_REQUESTS");
    expect(shouldRetryQuery(0, error)).toBe(false);
  });

  it("keeps a server-supplied Arabic reason for other plain errors", async () => {
    const api = clientAnswering(() => new Response(JSON.stringify({ error: "تم حظر الوصول مؤقتاً بسبب نشاط مشبوه", retryAfter: 60 }), { status: 403 }));
    const error = await failure(api.list.query());
    expect(error.message).toBe("تم حظر الوصول مؤقتاً بسبب نشاط مشبوه");
    expect(error.data?.code).toBe("FORBIDDEN");
  });

  it("passes valid tRPC success and error responses through untouched", async () => {
    const ok = new Response(JSON.stringify({ result: { data: { json: [1, 2, 3] } } }), { status: 200 });
    expect(await normalizeTrpcResponse(ok)).toBe(ok);

    const trpcError = new Response(
      JSON.stringify({ error: { json: { message: "غير مصرح", code: -32001, data: { code: "UNAUTHORIZED", httpStatus: 401, path: "list" } } } }),
      { status: 401 },
    );
    expect(await normalizeTrpcResponse(trpcError)).toBe(trpcError);

    const api = clientAnswering(() => new Response(JSON.stringify({ result: { data: { json: [4, 5] } } }), { status: 200 }));
    await expect(api.list.query()).resolves.toEqual([4, 5]);
  });

  it("retries ordinary failures once and never retries rate limits", () => {
    const ordinary = { data: { code: "INTERNAL_SERVER_ERROR" } };
    expect(shouldRetryQuery(0, ordinary)).toBe(true);
    expect(shouldRetryQuery(1, ordinary)).toBe(false);
    expect(shouldRetryQuery(0, new Error("network"))).toBe(true);
    expect(shouldRetryQuery(0, { data: { code: "TOO_MANY_REQUESTS" } })).toBe(false);
  });
});

function fakeExpress(url: string, query: Record<string, string> = {}) {
  const req = { originalUrl: url, url, query } as unknown as Request;
  const res = {
    statusCode: 200,
    body: undefined as unknown,
    headers: {} as Record<string, string>,
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(payload: unknown) {
      res.body = payload;
      return res;
    },
    setHeader(name: string, value: string) {
      res.headers[name.toLowerCase()] = value;
      return res;
    },
  };
  return { req, res, expressRes: res as unknown as ExpressResponse };
}

describe("server API rejection helper", () => {
  it("recognises tRPC paths only", () => {
    expect(isTrpcRequest({ originalUrl: "/api/trpc/sales.list?input=%7B%7D" } as Request)).toBe(true);
    expect(isTrpcRequest({ originalUrl: "/api/trpc" } as Request)).toBe(true);
    expect(isTrpcRequest({ originalUrl: "/api/upload-image" } as Request)).toBe(false);
    expect(isTrpcRequest({ originalUrl: "/api/trpcx" } as Request)).toBe(false);
  });

  it("sends a superjson tRPC envelope with the procedure path on tRPC calls", () => {
    const { req, res, expressRes } = fakeExpress("/api/trpc/sales.list?input=%7B%7D");
    sendApiRejection(req, expressRes, { status: 403, code: "FORBIDDEN", message: "طلب مرفوض", retryAfterSeconds: 30 });
    expect(res.statusCode).toBe(403);
    expect(res.headers["retry-after"]).toBe("30");
    expect(res.body).toEqual({
      error: { json: { message: "طلب مرفوض", code: -32003, data: { code: "FORBIDDEN", httpStatus: 403, path: "sales.list", stack: null } } },
    });
  });

  it("answers batched tRPC calls with one envelope per procedure", () => {
    const { req, res, expressRes } = fakeExpress("/api/trpc/sales.list,inventory.list?batch=1", { batch: "1" });
    sendApiRejection(req, expressRes, { status: 429, code: "TOO_MANY_REQUESTS", message: "انتظر" });
    expect(Array.isArray(res.body)).toBe(true);
    const paths = (res.body as Array<{ error: { json: { data: { path: string } } } }>).map((entry) => entry.error.json.data.path);
    expect(paths).toEqual(["sales.list", "inventory.list"]);
  });

  it("keeps the previous plain JSON body for non-tRPC endpoints", () => {
    const { req, res, expressRes } = fakeExpress("/api/upload-image");
    sendApiRejection(req, expressRes, { status: 413, code: "PAYLOAD_TOO_LARGE", message: "حجم الطلب كبير جداً" });
    expect(res.statusCode).toBe(413);
    expect(res.body).toEqual({ error: "حجم الطلب كبير جداً" });

    const csrf = fakeExpress("/api/upload-image");
    sendApiRejection(csrf.req, csrf.expressRes, {
      status: 419,
      code: "FORBIDDEN",
      message: "CSRF token missing. Please retry.",
      legacyBody: { error: "CSRF token missing. Please retry.", code: "CSRF_RETRY" },
    });
    expect(csrf.res.statusCode).toBe(419);
    expect(csrf.res.body).toEqual({ error: "CSRF token missing. Please retry.", code: "CSRF_RETRY" });
  });
});
