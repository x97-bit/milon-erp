import type { RequestHandler } from "express";

export interface BoosthisOptions {
  bubble?: boolean;
  projectKey?: string | null;
}

export interface NodeTelemetryOptions {
  installId?: string;
  inviteKey?: string;
  endpoint?: string;
  appName?: string;
  issuesOnly?: boolean;
  shareMeterWithAI?: boolean;
  crashDetails?: boolean;
}

export function boosthis(options?: BoosthisOptions): RequestHandler;
export function enableTelemetry(options: NodeTelemetryOptions): unknown;
