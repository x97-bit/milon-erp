import { describe, expect, it } from "vitest";
import type { Request, Response } from "express";
import {
  createScheduledTaskSignature,
  isValidScheduledTaskSignature,
  scheduledTaskAuth,
} from "./scheduledTaskAuth";

const secret = "scheduled-task-test-secret";
const taskUid = "eJB7z9e5hh9ZcyrwBbEwwE";
const path = "/api/scheduled/backup";

describe("scheduled task authentication", () => {
  it("accepts a signature bound to the task, method, and endpoint", () => {
    const signature = createScheduledTaskSignature("POST", path, taskUid, secret);
    expect(isValidScheduledTaskSignature({ method: "POST", path, taskUid, signature, secret })).toBe(true);
  });

  it("rejects replaying a valid signature against a different endpoint or task", () => {
    const signature = createScheduledTaskSignature("POST", path, taskUid, secret);
    expect(isValidScheduledTaskSignature({ method: "POST", path: "/api/scheduled/warranty-check", taskUid, signature, secret })).toBe(false);
    expect(isValidScheduledTaskSignature({ method: "POST", path, taskUid: "RE4FP5CXCBvqVxdCPWBdHu", signature, secret })).toBe(false);
  });

  it("blocks unsigned scheduled requests before their handlers run", () => {
    const originalSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = secret;
    const status = { code: 0 };
    const response = {
      status: (code: number) => {
        status.code = code;
        return response;
      },
      json: () => response,
    } as unknown as Response;
    const next = () => {
      throw new Error("unsigned request must not continue");
    };

    scheduledTaskAuth({ method: "POST", path, body: {} } as unknown as Request, response, next);
    expect(status.code).toBe(403);
    process.env.JWT_SECRET = originalSecret;
  });
});
