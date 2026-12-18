import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NextFunction, Request, Response } from "express";
import { csrfProtection } from "./middleware/csrf";

function requestFrom(origin: string): Request {
  return {
    method: "POST",
    path: "/api/trpc/users.login",
    headers: { origin, "x-csrf-token": "same-token" },
    cookies: { milon_csrf: "same-token" },
  } as unknown as Request;
}

describe("CSRF preview origins", () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const next = vi.fn() as NextFunction;
  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  const response = { cookie: vi.fn(), status, json } as unknown as Response;

  beforeEach(() => vi.clearAllMocks());
  afterEach(() => { process.env.NODE_ENV = originalNodeEnv; });

  it("allows localhost and managed HTTPS preview hosts in development", () => {
    process.env.NODE_ENV = "development";
    csrfProtection(requestFrom("http://127.0.0.1:3001"), response, next);
    expect(next).toHaveBeenCalledTimes(1);

    vi.clearAllMocks();
    csrfProtection(requestFrom("https://3001-example.manus.computer"), response, next);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("does not allow managed preview hosts in production", () => {
    process.env.NODE_ENV = "production";
    csrfProtection(requestFrom("https://3001-example.manus.computer"), response, next);
    expect(next).not.toHaveBeenCalled();
    expect(status).toHaveBeenCalledWith(403);
  });
});
