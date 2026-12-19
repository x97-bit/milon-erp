// SEC-01 / SEC-03: one place that decides which address a request "comes from".
//
// Why: the CF-Connecting-IP header was trusted from anybody, and in production the login limiter was
// skipped when the header was missing. A caller who reaches the origin directly could therefore pick
// any address (or none) and never be limited. The rule here is:
//   * the header is believed only when the TCP peer is a known proxy (loopback, private ranges, the
//     published Cloudflare ranges, or CIDRs added through TRUSTED_PROXY_CIDRS);
//   * the header value must be a real IP literal;
//   * otherwise the TCP peer address is the client.
// When the peer is a proxy but no header was sent the request is "unattributed": the peer address is
// returned, flagged, and callers give that shared bucket a much higher ceiling so that unrelated
// users behind one proxy are not blocked together.
//
// Rollback: CLIENT_IP_LEGACY_TRUST=1 restores the old behaviour (header trusted from any peer).
import net from "node:net";

export type ClientAddress = {
  ip: string;
  source: "header" | "socket" | "proxy-unattributed" | "legacy-header";
  /** false when the address is only the address of a proxy, shared by many people */
  attributed: boolean;
};

// Snapshot of https://www.cloudflare.com/ips-v4 and /ips-v6 taken 2026-11-26.
const CLOUDFLARE_CIDRS = [
  "173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22", "141.101.64.0/18",
  "108.162.192.0/18", "190.93.240.0/20", "188.114.96.0/20", "197.234.240.0/22", "198.41.128.0/17",
  "162.158.0.0/15", "104.16.0.0/13", "104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22",
  "2400:cb00::/32", "2606:4700::/32", "2803:f800::/32", "2405:b500::/32", "2405:8100::/32",
  "2a06:98c0::/29", "2c0f:f248::/32",
];
const LOCAL_PROXY_CIDRS = [
  "127.0.0.0/8", "::1/128", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16",
  "100.64.0.0/10", "fc00::/7", "fe80::/10",
];

let cachedList: net.BlockList | null = null;
let cachedKey = "";

function buildList(extra: string): net.BlockList {
  const list = new net.BlockList();
  const add = (cidr: string) => {
    const [addr, prefixText] = cidr.trim().split("/");
    const family = net.isIP(addr);
    const prefix = Number(prefixText);
    if (!family || !Number.isInteger(prefix)) return;
    try {
      list.addSubnet(addr, prefix, family === 6 ? "ipv6" : "ipv4");
    } catch {
      /* ignore a malformed entry rather than failing every request */
    }
  };
  [...LOCAL_PROXY_CIDRS, ...CLOUDFLARE_CIDRS].forEach(add);
  extra.split(",").filter((s) => s.trim()).forEach(add);
  return list;
}

function proxyList(): net.BlockList {
  const extra = process.env.TRUSTED_PROXY_CIDRS || "";
  if (!cachedList || cachedKey !== extra) {
    cachedList = buildList(extra);
    cachedKey = extra;
  }
  return cachedList;
}

export function normalizeIp(value: unknown): string {
  if (typeof value !== "string") return "";
  let v = value.trim();
  if (v.toLowerCase().startsWith("::ffff:") && net.isIPv4(v.slice(7))) v = v.slice(7);
  return net.isIP(v) ? v : "";
}

/** True when the address belongs to a proxy we are willing to believe (not an end user). */
export function isTrustedProxyAddress(address: unknown): boolean {
  const ip = normalizeIp(address);
  if (!ip) return false;
  return proxyList().check(ip, net.isIPv6(ip) ? "ipv6" : "ipv4");
}

function headerValue(req: any, name: string): string {
  const raw = req?.headers?.[name];
  const first = Array.isArray(raw) ? raw[0] : raw;
  return typeof first === "string" ? first : "";
}

export function resolveClientAddress(req: any): ClientAddress {
  const peer = normalizeIp(req?.socket?.remoteAddress);
  const claimed = normalizeIp(headerValue(req, "cf-connecting-ip"));

  if (process.env.CLIENT_IP_LEGACY_TRUST === "1") {
    const legacy = headerValue(req, "cf-connecting-ip") || peer || "unknown";
    return { ip: legacy, source: "legacy-header", attributed: true };
  }
  if (!peer) {
    // No socket information at all (synthetic request). Never believe a header we cannot anchor.
    return { ip: "unknown", source: "socket", attributed: false };
  }
  if (isTrustedProxyAddress(peer)) {
    if (claimed) return { ip: claimed, source: "header", attributed: true };
    return { ip: peer, source: "proxy-unattributed", attributed: false };
  }
  return { ip: peer, source: "socket", attributed: true };
}

export function getTrustedClientIp(req: any): string {
  return resolveClientAddress(req).ip;
}
