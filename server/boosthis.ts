import type { Express } from "express";
import { boosthis, enableTelemetry } from "./boosthisRuntimeBridge.mjs";

const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function installBoosthisServer(app: Express): boolean {
  if (
    process.env.NODE_ENV !== "production" ||
    process.env.BOOSTHIS_DISABLED === "1"
  ) {
    return false;
  }

  const inviteKey = (
    process.env.BOOSTHIS_INVITE_KEY ??
    process.env.VITE_BOOSTHIS_INVITE_KEY
  )?.trim();
  const installId = process.env.BOOSTHIS_INSTALL_ID?.trim();
  if (!inviteKey || !installId || !UUID_V4.test(installId)) return false;

  try {
    app.use(boosthis({
      bubble: false,
      projectKey: inviteKey,
    }));
    enableTelemetry({
      installId,
      inviteKey,
      endpoint: "https://www.boosthis.com/api",
      appName: "Milon ERP Server",
      issuesOnly: true,
      shareMeterWithAI: true,
      crashDetails: false,
    });
    return true;
  } catch {
    console.warn("[Monitoring] Server performance monitoring did not start.");
    return false;
  }
}
