import { afterPrimaryContent } from "./afterPrimaryContent";

const MILON_ROUTES = [
  "/",
  "/landing",
  "/login",
  "/register",
  "/dashboard",
  "/sales",
  "/new-sale",
  "/inventory",
  "/inventory/movements",
  "/suppliers",
  "/purchases",
  "/purchases/account-statement",
  "/accounting",
  "/cash-register",
  "/account-statements",
  "/journal",
  "/debts",
  "/installments",
  "/delivery",
  "/maintenance",
  "/warranties",
  "/loyalty",
  "/hr",
  "/admin/audit-log",
  "/reports",
  "/stats",
  "/settings",
  "/profile",
  "/trash",
  "/support",
  "/super-admin",
  "/super-admin/management",
  "/super-admin/audit-log",
  "/super-admin/usage",
  "/super-admin/monitoring",
  "/super-admin/backups",
  "/super-admin/agents",
  "/super-admin/subscription-plans",
  "/super-admin/support",
  "/blog",
  "/about",
  "/terms",
  "/privacy",
  "/repair-tracking",
  "/warranty/verify",
] as const;

const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function configured(): { inviteKey: string; installId: string } | null {
  const inviteKey = import.meta.env.VITE_BOOSTHIS_INVITE_KEY?.trim();
  const installId = import.meta.env.VITE_BOOSTHIS_INSTALL_ID?.trim();
  if (!inviteKey || !installId || !UUID_V4.test(installId)) return null;
  return { inviteKey, installId };
}

export function scheduleBoosthisWeb(): void {
  if (!import.meta.env.PROD) return;
  const settings = configured();
  if (!settings || import.meta.env.MODE === "test") return;

  const start = async () => {
    try {
      const { enableTelemetry, registerWebRoutes, startWebVitals } =
        await import("@workspace/boosthis-runtime-web");

      startWebVitals({
        bubble: false,
        projectKey: settings.inviteKey,
        watchCalls: true,
        countBodyErrors: false,
      });
      registerWebRoutes([...MILON_ROUTES]);
      const telemetry = enableTelemetry({
        installId: settings.installId,
        inviteKey: settings.inviteKey,
        endpoint: "https://www.boosthis.com/api",
        appName: "Milon ERP Web",
        issuesOnly: true,
        shareMeterWithAI: true,
        sendPageMap: false,
        crashDetails: false,
      });
      await telemetry.consent();
    } catch {
      console.warn("[Monitoring] Browser performance monitoring did not start.");
    }
  };

  afterPrimaryContent(() => void start());
}
