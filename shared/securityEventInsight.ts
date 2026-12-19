/**
 * Pure helpers that turn a raw audit row into something a super admin can act
 * on: a readable device label and a severity verdict. No dependencies, no I/O,
 * shared by the server (classification) and the client (rendering).
 */

export type DeviceKind = "desktop" | "mobile" | "tablet" | "bot" | "unknown";
export type DeviceInfo = {
  browser: string | null;
  browserVersion: string | null;
  os: string | null;
  kind: DeviceKind;
  /** "Edge 158 · Windows 10/11" */
  label: string;
};

const BOT_PATTERN =
  /(bot|crawler|spider|slurp|curl\/|wget\/|python-requests|python-urllib|aiohttp|go-http-client|java\/|okhttp|libwww|httpclient|node-fetch|axios\/|postmanruntime|insomnia|sqlmap|nikto|nmap|masscan|dirbuster|gobuster|wpscan|zgrab|censys|nuclei|httpx)/i;

function major(version: string | undefined | null): string | null {
  if (!version) return null;
  const first = version.split(/[._]/)[0];
  return first && /^\d+$/.test(first) ? first : null;
}

function detectBrowser(ua: string): { name: string; version: string | null } | null {
  const rules: Array<[RegExp, string]> = [
    [/EdgiOS\/([\d.]+)/, "Edge"],
    [/EdgA\/([\d.]+)/, "Edge"],
    [/Edg(?:e)?\/([\d.]+)/, "Edge"],
    [/OPR\/([\d.]+)/, "Opera"],
    [/SamsungBrowser\/([\d.]+)/, "Samsung Internet"],
    [/YaBrowser\/([\d.]+)/, "Yandex"],
    [/CriOS\/([\d.]+)/, "Chrome"],
    [/FxiOS\/([\d.]+)/, "Firefox"],
    [/Firefox\/([\d.]+)/, "Firefox"],
    [/Chrome\/([\d.]+)/, "Chrome"],
    [/Version\/([\d.]+).*Safari\//, "Safari"],
  ];
  for (const [pattern, name] of rules) {
    const match = pattern.exec(ua);
    if (match) return { name, version: major(match[1]) };
  }
  return null;
}

function detectOs(ua: string): { name: string; kind: DeviceKind } | null {
  let match: RegExpExecArray | null;
  if ((match = /iPhone OS ([\d_]+)/.exec(ua))) return { name: `iOS ${match[1].split("_").slice(0, 2).join(".")}`, kind: "mobile" };
  if ((match = /iPad.*OS ([\d_]+)/.exec(ua))) return { name: `iPadOS ${match[1].split("_").slice(0, 2).join(".")}`, kind: "tablet" };
  if (/iPhone/.test(ua)) return { name: "iOS", kind: "mobile" };
  if (/iPad/.test(ua)) return { name: "iPadOS", kind: "tablet" };
  if ((match = /Android ([\d.]+)/.exec(ua))) {
    return { name: `Android ${major(match[1]) ?? match[1]}`, kind: /Mobile/.test(ua) ? "mobile" : "tablet" };
  }
  if (/Android/.test(ua)) return { name: "Android", kind: /Mobile/.test(ua) ? "mobile" : "tablet" };
  // Windows 11 still reports "Windows NT 10.0"; the two cannot be told apart.
  if (/Windows NT 10\.0/.test(ua)) return { name: "Windows 10/11", kind: "desktop" };
  if (/Windows NT 6\.3/.test(ua)) return { name: "Windows 8.1", kind: "desktop" };
  if (/Windows NT 6\.1/.test(ua)) return { name: "Windows 7", kind: "desktop" };
  if (/Windows/.test(ua)) return { name: "Windows", kind: "desktop" };
  if (/CrOS/.test(ua)) return { name: "ChromeOS", kind: "desktop" };
  if (/Mac OS X/.test(ua)) return { name: "macOS", kind: "desktop" };
  if (/Linux/.test(ua)) return { name: "Linux", kind: "desktop" };
  return null;
}

export function parseUserAgent(raw: string | null | undefined): DeviceInfo {
  const ua = (raw ?? "").slice(0, 512).trim();
  if (!ua) return { browser: null, browserVersion: null, os: null, kind: "unknown", label: "—" };
  if (BOT_PATTERN.test(ua)) {
    // Scanners often prefix "Mozilla/5.0"; name the matched tool instead of the prefix.
    const leading = /^([A-Za-z][\w.-]*)(?:\/([\d.]+))?/.exec(ua);
    // The whole product token containing the match, e.g. "Googlebot/2.1" or "zgrab/0.x".
    const token = ua
      .split(/[\s;()+]+/)
      .find(part => !/^mozilla\//i.test(part) && BOT_PATTERN.test(part) && /^[A-Za-z]/.test(part));
    const tool =
      leading && !/^mozilla$/i.test(leading[1])
        ? leading
        : token
          ? /^([A-Za-z][\w.-]*)(?:\/([\d.]+))?/.exec(token)
          : null;
    const name = tool ? tool[1] : "Automated client";
    return { browser: name, browserVersion: major(tool?.[2]), os: null, kind: "bot", label: `${name}${tool?.[2] ? ` ${major(tool[2]) ?? tool[2]}` : ""}` };
  }
  const browser = detectBrowser(ua);
  const os = detectOs(ua);
  const browserText = browser ? `${browser.name}${browser.version ? ` ${browser.version}` : ""}` : null;
  const label = [browserText, os?.name].filter(Boolean).join(" · ") || ua.slice(0, 60);
  return {
    browser: browser?.name ?? null,
    browserVersion: browser?.version ?? null,
    os: os?.name ?? null,
    kind: os?.kind ?? "unknown",
    label,
  };
}

// ==================== SEVERITY ====================

/** Events produced by the request filter and the rate/flood guards. */
export const THREAT_ACTIONS = [
  "security_blocked",
  "scanner_blocked",
  "ddos_blocked",
  "possible_exfiltration",
  "ip_auto_blocked",
] as const;
export const SIGNIN_FAILURE_ACTIONS = ["login_failed", "login_rate_limited"] as const;
export const SECURITY_ADMIN_ACTIONS = ["ip_manual_blocked", "ip_unblocked", "sessions_revoked"] as const;
export const SECURITY_ACTIONS = [...THREAT_ACTIONS, ...SIGNIN_FAILURE_ACTIONS, ...SECURITY_ADMIN_ACTIONS] as const;

export const AUDIT_CATEGORIES = ["all", "security", "threats", "signin_failures", "security_admin"] as const;
export type AuditCategory = (typeof AUDIT_CATEGORIES)[number];

export function actionsForCategory(category: AuditCategory | undefined): readonly string[] | null {
  switch (category) {
    case "security":
      return SECURITY_ACTIONS;
    case "threats":
      return THREAT_ACTIONS;
    case "signin_failures":
      return SIGNIN_FAILURE_ACTIONS;
    case "security_admin":
      return SECURITY_ADMIN_ACTIONS;
    default:
      return null;
  }
}

/**
 * attack          – anonymous traffic the current rules still reject (scanners, probes)
 * user_rejected   – a signed-in user's request was rejected (usually a bug or odd input, not an attacker)
 * false_positive  – recorded by an older rule; the current filter accepts the same request
 * signin_failure  – wrong password / sign-in rate limit
 * admin           – a super-admin security action (block, unblock, revoke)
 * normal          – everything else
 */
export type Severity = "attack" | "user_rejected" | "false_positive" | "signin_failure" | "admin" | "normal";

export type RescanVerdict = "still_blocked" | "now_allowed" | "not_rescannable";

export function parseDetailsObject(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function classifySeverity(row: {
  action: string;
  userId: string | null;
  details: Record<string, unknown>;
  rescan?: RescanVerdict;
}): Severity {
  const { action } = row;
  if ((SIGNIN_FAILURE_ACTIONS as readonly string[]).includes(action)) return "signin_failure";
  if ((SECURITY_ADMIN_ACTIONS as readonly string[]).includes(action)) return "admin";
  if (!(THREAT_ACTIONS as readonly string[]).includes(action)) return "normal";
  if (action === "security_blocked" && row.rescan === "now_allowed") return "false_positive";
  const signedIn = Boolean(row.userId) || row.details.signedIn === true;
  if (signedIn && action !== "scanner_blocked") return "user_rejected";
  return "attack";
}
