import { createHmac, timingSafeEqual } from "crypto";
import type { NextFunction, Request, Response } from "express";

const SIGNATURE_PREFIX = "milon:heartbeat:v1";

type ScheduledTaskPayload = {
  taskUid?: unknown;
  signature?: unknown;
};

export type VerifiedScheduledTaskRequest = Request & {
  scheduledTask?: { taskUid: string };
};

function signingSecret(): string | null {
  // A dedicated secret can be introduced later without invalidating active jobs.
  // JWT_SECRET is already mandatory, private, and domain-separated below.
  return process.env.SCHEDULED_TASK_SECRET || process.env.JWT_SECRET || null;
}

export function scheduledTaskSignatureInput(method: string, path: string, taskUid: string): string {
  return `${SIGNATURE_PREFIX}:${method.toUpperCase()}:${path}:${taskUid}`;
}

export function createScheduledTaskSignature(method: string, path: string, taskUid: string, secret = signingSecret()): string {
  if (!secret) throw new Error("Scheduled task signing secret is not configured");
  return createHmac("sha256", secret)
    .update(scheduledTaskSignatureInput(method, path, taskUid))
    .digest("hex");
}

export function isValidScheduledTaskSignature(params: {
  method: string;
  path: string;
  taskUid: string;
  signature: string;
  secret?: string | null;
}): boolean {
  const { method, path, taskUid, signature, secret = signingSecret() } = params;
  if (!secret || !/^[a-zA-Z0-9_-]{8,80}$/.test(taskUid) || !/^[a-f0-9]{64}$/i.test(signature)) {
    return false;
  }

  const expected = Buffer.from(createScheduledTaskSignature(method, path, taskUid, secret), "hex");
  const received = Buffer.from(signature, "hex");
  return expected.length === received.length && timingSafeEqual(expected, received);
}

/**
 * Rejects direct internet calls to scheduled handlers. Heartbeat payloads carry
 * an HMAC bound to the exact HTTP method, endpoint path, and platform task UID.
 */
export function scheduledTaskAuth(req: Request, res: Response, next: NextFunction): void {
  const payload = (req.body ?? {}) as ScheduledTaskPayload;
  const taskUid = typeof payload.taskUid === "string" ? payload.taskUid : "";
  const signature = typeof payload.signature === "string" ? payload.signature : "";

  if (!isValidScheduledTaskSignature({ method: req.method, path: req.path, taskUid, signature })) {
    res.status(403).json({ error: "Scheduled task authentication failed" });
    return;
  }

  (req as VerifiedScheduledTaskRequest).scheduledTask = { taskUid };
  next();
}
