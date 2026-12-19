/**
 * Comprehensive Security Middleware
 * 
 * Protections:
 * 1. Input sanitization (XSS prevention)
 * 2. SQL injection pattern detection
 * 3. Request payload validation
 * 4. Suspicious activity detection
 * 5. IP-based blocking
 * 6. Request fingerprinting
 */
import { Request, Response, NextFunction } from "express";
import { logAuditEvent } from "../auth";
import { sendApiRejection } from "./apiErrorResponse";
import { apiBudgetKey, getRequestPrincipal, isSignInRequest } from "./requestPrincipal";
import { getTrustedClientIp } from "../clientAddress";

// ==================== IP BLOCKING ====================
// Blocked IPs (in-memory store - persists until server restart)
type BlockRecord = { reason: string; blockedAt: number; expiresAt: number; manual: boolean };
const blockedIPs: Map<string, BlockRecord> = new Map();
const suspiciousActivity: Map<string, { count: number; firstSeen: number }> = new Map();

const BLOCK_DURATION = 5 * 60 * 1000; // 5 minute block (reduced from 1 hour)
const SUSPICIOUS_THRESHOLD = 50; // 50 suspicious requests = block (increased from 10)
const SUSPICIOUS_WINDOW = 5 * 60 * 1000; // 5 minute window

export function getBlockedIPs(): Array<{ ip: string } & BlockRecord> {
  const now = Date.now();
  const result: Array<{ ip: string } & BlockRecord> = [];
  const entries = Array.from(blockedIPs.entries());
  for (const [ip, data] of entries) {
    if (data.expiresAt > now) {
      result.push({ ip, ...data });
    } else {
      blockedIPs.delete(ip);
    }
  }
  return result;
}

/**
 * Automatic blocks come from traffic patterns seen on an IP. Shop staff and
 * mobile-carrier customers share public IPs, so an automatic block applies
 * only to anonymous API requests: signed-in users on that IP keep working
 * (their own volume is capped per user), and the app shell still loads so a
 * blocked visitor sees a readable message instead of raw JSON. Manual admin
 * blocks apply to every request from the IP.
 */
export function blockIP(
  ip: string,
  reason: string,
  durationMs: number = BLOCK_DURATION,
  options: { manual?: boolean } = {},
): void {
  blockedIPs.set(ip, {
    reason,
    blockedAt: Date.now(),
    expiresAt: Date.now() + durationMs,
    manual: options.manual === true,
  });
}

function isApiPath(path: string): boolean {
  return path === "/api" || path.startsWith("/api/");
}

function blockApplies(record: BlockRecord, req: Request): boolean {
  if (record.manual) return true;
  // Staff on a shared IP can still sign in after someone else tripped the block.
  if (isSignInRequest(req)) return false;
  return isApiPath(req.path) && !getRequestPrincipal(req);
}

export function unblockIP(ip: string): boolean {
  return blockedIPs.delete(ip);
}

type Attribution = { ipAddress: string; userId?: string; storeId?: string };

/**
 * Who a security event belongs to. Signed-in requests carry the verified
 * session principal (resolved before this middleware), so the super-admin log
 * shows the real user and store instead of "visitor / system".
 */
function attributionFor(req: Request, ip: string): Attribution {
  const principal = getRequestPrincipal(req);
  return {
    ipAddress: ip,
    userId: principal?.userId || undefined,
    storeId: principal?.storeId || undefined,
  };
}

function recordSuspiciousActivity(offender: string, reason: string, who: Attribution): void {
  const now = Date.now();
  const record = suspiciousActivity.get(offender);

  if (!record || now - record.firstSeen > SUSPICIOUS_WINDOW) {
    suspiciousActivity.set(offender, { count: 1, firstSeen: now });
    return;
  }

  record.count++;

  if (record.count >= SUSPICIOUS_THRESHOLD) {
    blockIP(offender, `Auto-blocked: ${reason} (${record.count} suspicious requests in ${SUSPICIOUS_WINDOW / 1000}s)`);
    suspiciousActivity.delete(offender);
    logAuditEvent({
      action: "ip_auto_blocked",
      userId: who.userId,
      storeId: who.storeId,
      // The offender key of a signed-in user is "user:<store>:<id>", not an
      // address; the audit column stores the real client IP (max 45 chars).
      details: { ip: who.ipAddress, reason, count: record.count, signedIn: Boolean(who.userId) },
      ipAddress: who.ipAddress,
    }).catch(() => {});
  }
}

// ==================== XSS SANITIZATION ====================
const XSS_PATTERNS = [
  /<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/i,
  /javascript:/i,
  /\bon\w+\s*=/i, // onclick=, onerror=, etc. ("condition=" is not a handler)
  /<iframe/i,
  /<object/i,
  /<embed/i,
  /<link.*?href/i,
  /data:text\/html/i,
  /vbscript:/i,
  /expression\s*\(/i,
];
// Never use the /g flag with .test(): it keeps lastIndex between calls, so the
// same payload sent twice would pass every second time.

function containsXSS(value: string): boolean {
  return XSS_PATTERNS.some(pattern => pattern.test(value));
}

function sanitizeString(value: string): string {
  // HTML entity encoding for dangerous characters
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;")
    .replace(/\//g, "&#x2F;");
}

// ==================== SQL INJECTION DETECTION ====================
const SQL_INJECTION_PATTERNS = [
  /(\b(SELECT|INSERT|UPDATE|DELETE|DROP|CREATE|ALTER|EXEC|EXECUTE|UNION|TRUNCATE|DECLARE)\b.*\b(FROM|INTO|TABLE|DATABASE|WHERE|SET|VALUES)\b)/i,
  /(\b(OR|AND)\b\s+\d+\s*=\s*\d+)/i, // OR 1=1, AND 1=1
  // Comment terminator right after a closing quote/paren: admin'-- , x' # , 1')/*
  // A bare "--", "#" or "/*" is NOT an attack: nanoid ids (k5HN…b2--TM…),
  // invoice numbers (#125) and notes contain them, and every value reaches
  // the database through bound parameters.
  /['"`]\s*\)*\s*((--|#)(\s|$)|\/\*)/,
  // Quote-breaking tautology: ' OR 'a'='a , ') OR ('1'='1 , " OR ""="
  /['"`]\s*\)*\s*\b(OR|AND)\b\s*\(*\s*['"`]?\w*['"`]?\s*(=|<|>|\bLIKE\b)/i,
  // Keywords glued with inline comments: UNION/**/SELECT
  /\b(UNION|SELECT|INSERT|UPDATE|DELETE|DROP|FROM|WHERE|AND|OR)\b\s*\/\*.*?\*\/\s*\w/i,
  /(\bUNION\b\s+\bSELECT\b)/i,
  /(\bDROP\b\s+\bTABLE\b)/i,
  /(\bINSERT\b\s+\bINTO\b)/i,
  /(\bDELETE\b\s+\bFROM\b)/i,
  /(;.*\b(DROP|DELETE|INSERT|UPDATE|CREATE)\b)/i, // Stacked queries
  /(\bSLEEP\s*\(\s*\d+\s*\))/i, // Time-based injection
  /(\bBENCHMARK\s*\()/i,
  /(\bWAITFOR\b\s+\bDELAY\b)/i,
  /(\bLOAD_FILE\s*\()/i,
  /(\bINTO\s+OUTFILE\b)/i,
];

function containsSQLInjection(value: string): boolean {
  return SQL_INJECTION_PATTERNS.some(pattern => pattern.test(value));
}

// ==================== PATH TRAVERSAL DETECTION ====================
const PATH_TRAVERSAL_PATTERNS = [
  /\.\.\//,
  /\.\.\\/,
  /%2e%2e/i,
  /%252e%252e/i,
  /\.\.%2f/i,
  /etc\/passwd/i,
  /etc\/shadow/i,
  /proc\/self/i,
  /windows\/system32/i,
];

function containsPathTraversal(value: string): boolean {
  return PATH_TRAVERSAL_PATTERNS.some(pattern => pattern.test(value));
}

// ==================== DEEP SCAN OBJECT ====================
const MAX_SCAN_DEPTH = 64;

/**
 * tRPC GET requests carry their whole input as one JSON string
 * (?input={"json":{...}}). Scanning that raw text let JSON punctuation and
 * neighbouring keys combine into false "attacks"; the scanner now parses it
 * and checks every key and leaf value on its own.
 */
function parseJsonContainer(value: string): unknown {
  const trimmed = value.trim();
  if (trimmed.length < 2) return undefined;
  const first = trimmed[0];
  const last = trimmed[trimmed.length - 1];
  if (!((first === "{" && last === "}") || (first === "[" && last === "]"))) return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    return undefined;
  }
}

function deepScanObject(obj: any, path: string = "", depth = 0): { safe: boolean; threat?: string; location?: string } {
  if (obj === null || obj === undefined) return { safe: true };
  if (depth > MAX_SCAN_DEPTH) return { safe: false, threat: "excessive_nesting", location: path };

  if (typeof obj === "string") {
    const parsed = parseJsonContainer(obj);
    if (parsed !== undefined && typeof parsed === "object" && parsed !== null) {
      return deepScanObject(parsed, path, depth + 1);
    }
    if (containsSQLInjection(obj)) {
      return { safe: false, threat: "sql_injection", location: path };
    }
    if (containsXSS(obj)) {
      return { safe: false, threat: "xss", location: path };
    }
    if (containsPathTraversal(obj)) {
      return { safe: false, threat: "path_traversal", location: path };
    }
    return { safe: true };
  }

  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i++) {
      const result = deepScanObject(obj[i], `${path}[${i}]`, depth + 1);
      if (!result.safe) return result;
    }
    return { safe: true };
  }

  if (typeof obj === "object") {
    // Prevent prototype pollution (only check own properties, not inherited)
    if (Object.prototype.hasOwnProperty.call(obj, "__proto__") || 
        Object.prototype.hasOwnProperty.call(obj, "constructor") || 
        Object.prototype.hasOwnProperty.call(obj, "prototype")) {
      return { safe: false, threat: "prototype_pollution", location: path };
    }
    
    for (const key of Object.keys(obj)) {
      // Check key names too
      if (containsSQLInjection(key) || containsXSS(key)) {
        return { safe: false, threat: "malicious_key", location: `${path}.${key}` };
      }
      const result = deepScanObject(obj[key], `${path}.${key}`, depth + 1);
      if (!result.safe) return result;
    }
    return { safe: true };
  }

  return { safe: true };
}

/**
 * Re-check a recorded security_blocked event against the CURRENT rules, so the
 * super-admin log can label events written by an older, over-eager rule as
 * false positives instead of attacks. Only the URL is stored, so URL and query
 * events can be re-checked; body events cannot.
 */
export function rescanRecordedRequest(details: Record<string, unknown>): "still_blocked" | "now_allowed" | "not_rescannable" {
  const url = typeof details.url === "string" ? details.url : "";
  const location = typeof details.location === "string" ? details.location : "";
  if (!url || url.length > 16_384) return "not_rescannable";
  if (location === "url") return containsPathTraversal(url) ? "still_blocked" : "now_allowed";
  if (!location.startsWith("query")) return "not_rescannable";
  if (containsPathTraversal(url)) return "still_blocked";
  const queryIndex = url.indexOf("?");
  if (queryIndex < 0) return "not_rescannable";
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(url.slice(queryIndex + 1));
  } catch {
    return "not_rescannable";
  }
  const query: Record<string, string | string[]> = {};
  params.forEach((value, key) => {
    const existing = query[key];
    query[key] = existing === undefined ? value : Array.isArray(existing) ? [...existing, value] : [existing, value];
  });
  return deepScanObject(query, "query").safe ? "now_allowed" : "still_blocked";
}

// ==================== MAIN SECURITY MIDDLEWARE ====================
export function securityMiddleware(req: Request, res: Response, next: NextFunction): void {
  const ip = getTrustedClientIp(req);
  // A signed-in request is attributed to its user ("user:<store>:<user>"), so
  // a misbehaving account is blocked on its own instead of blocking every
  // coworker or carrier customer behind the same public IP.
  const principalKey = getRequestPrincipal(req) ? apiBudgetKey(req) : null;
  const offender = principalKey ?? ip;
  const who = attributionFor(req, ip);
  const signedIn = Boolean(who.userId);

  // 1. Check if IP is blocked
  const principalBlock = principalKey ? blockedIPs.get(principalKey) : undefined;
  if (principalBlock) {
    if (principalBlock.expiresAt <= Date.now()) {
      blockedIPs.delete(principalKey!);
    } else {
      const retryAfter = Math.ceil((principalBlock.expiresAt - Date.now()) / 1000);
      sendApiRejection(req, res, {
        status: 403,
        code: "FORBIDDEN",
        message: "تم حظر الوصول مؤقتاً بسبب نشاط مشبوه",
        legacyBody: { error: "تم حظر الوصول مؤقتاً بسبب نشاط مشبوه", retryAfter },
        retryAfterSeconds: retryAfter,
      });
      return;
    }
  }
  const blockRecord = blockedIPs.get(ip);
  if (blockRecord) {
    if (blockRecord.expiresAt <= Date.now()) {
      blockedIPs.delete(ip);
    } else if (blockApplies(blockRecord, req)) {
      const retryAfter = Math.ceil((blockRecord.expiresAt - Date.now()) / 1000);
      sendApiRejection(req, res, {
        status: 403,
        code: "FORBIDDEN",
        message: "تم حظر الوصول مؤقتاً بسبب نشاط مشبوه",
        legacyBody: { error: "تم حظر الوصول مؤقتاً بسبب نشاط مشبوه", retryAfter },
        retryAfterSeconds: retryAfter,
      });
      return;
    }
  }

  // 2. Check URL for path traversal
  if (containsPathTraversal(req.url)) {
    recordSuspiciousActivity(offender, "path_traversal_in_url", who);
    logAuditEvent({
      action: "security_blocked",
      userId: who.userId,
      storeId: who.storeId,
      details: { threat: "path_traversal", location: "url", url: req.url, signedIn },
      ipAddress: ip,
      userAgent: req.headers["user-agent"] || "",
    }).catch(() => {});
    sendApiRejection(req, res, { status: 400, code: "BAD_REQUEST", message: "طلب غير صالح" });
    return;
  }

  // 3. Check query parameters
  if (req.query) {
    const queryScan = deepScanObject(req.query, "query");
    if (!queryScan.safe) {
      recordSuspiciousActivity(offender, `${queryScan.threat}_in_query`, who);
      logAuditEvent({
        action: "security_blocked",
        userId: who.userId,
        storeId: who.storeId,
        details: { threat: queryScan.threat, location: queryScan.location, url: req.url, signedIn },
        ipAddress: ip,
        userAgent: req.headers["user-agent"] || "",
      }).catch(() => {});
      sendApiRejection(req, res, { status: 400, code: "BAD_REQUEST", message: "طلب غير صالح" });
      return;
    }
  }

  // 4. Check request body (for POST/PUT/PATCH)
  if (req.body && typeof req.body === "object") {
    const bodyScan = deepScanObject(req.body, "body");
    if (!bodyScan.safe) {
      recordSuspiciousActivity(offender, `${bodyScan.threat}_in_body`, who);
      logAuditEvent({
        action: "security_blocked",
        userId: who.userId,
        storeId: who.storeId,
        details: { threat: bodyScan.threat, location: bodyScan.location, method: req.method, url: req.url, signedIn },
        ipAddress: ip,
        userAgent: req.headers["user-agent"] || "",
      }).catch(() => {});
      sendApiRejection(req, res, { status: 400, code: "BAD_REQUEST", message: "طلب غير صالح - تم اكتشاف محتوى ضار" });
      return;
    }
  }

  // 5. Check for oversized payloads (additional layer beyond express.json limit)
  const contentLength = parseInt(req.headers["content-length"] || "0", 10);
  // SECURITY: Reduced from 10MB to 1MB for tRPC/API requests to prevent large payload attacks
  // that can cause DB errors and leak schema info. Image uploads have their own limit.
  const maxPayload = req.path.startsWith("/api/upload-image") ? 5 * 1024 * 1024 : 1 * 1024 * 1024;
  if (contentLength > maxPayload) {
    recordSuspiciousActivity(offender, "oversized_payload", who);
    sendApiRejection(req, res, { status: 413, code: "PAYLOAD_TOO_LARGE", message: "حجم الطلب كبير جداً" });
    return;
  }

  // 6. Block suspicious user agents
  const userAgent = req.headers["user-agent"] || "";
  const suspiciousAgents = ["sqlmap", "nikto", "nmap", "masscan", "dirbuster", "gobuster", "wpscan", "burpsuite"];
  if (suspiciousAgents.some(agent => userAgent.toLowerCase().includes(agent))) {
    blockIP(ip, `Blocked scanner: ${userAgent.slice(0, 50)}`, 24 * 60 * 60 * 1000); // 24h block
    logAuditEvent({
      action: "scanner_blocked",
      userId: who.userId,
      storeId: who.storeId,
      details: { userAgent: userAgent.slice(0, 200), ip, signedIn },
      ipAddress: ip,
    }).catch(() => {});
    sendApiRejection(req, res, { status: 403, code: "FORBIDDEN", message: "Access denied" });
    return;
  }

  next();
}

// ==================== ADDITIONAL SECURITY HEADERS ====================
export function additionalSecurityHeaders(req: Request, res: Response, next: NextFunction): void {
  // Prevent clickjacking
  res.setHeader("X-Frame-Options", "DENY");
  
  // Prevent MIME type sniffing
  res.setHeader("X-Content-Type-Options", "nosniff");
  
  // XSS Protection (legacy browsers)
  res.setHeader("X-XSS-Protection", "1; mode=block");
  
  // Referrer policy
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  
  // Permissions Policy (disable unnecessary browser features)
  // Smart attendance needs the front camera, precise location and Face ID / fingerprint on Milon's own pages only.
  res.setHeader(
    "Permissions-Policy",
    "camera=(self), microphone=(), geolocation=(self), payment=(), publickey-credentials-get=(self), publickey-credentials-create=(self), usb=()",
  );
  
  // Strict Transport Security (HTTPS enforcement)
  if (process.env.NODE_ENV === "production") {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains; preload");
  }
  
  // Remove server identification
  res.removeHeader("X-Powered-By");
  
  next();
}

// ==================== REQUEST ID MIDDLEWARE ====================
let requestCounter = 0;
export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  requestCounter++;
  const requestId = `${Date.now()}-${requestCounter}`;
  (req as any).requestId = requestId;
  res.setHeader("X-Request-ID", requestId);
  next();
}

// ==================== SECURITY STATS ====================
export function getSecurityStats() {
  const now = Date.now();
  let activeBlocks = 0;
  const entries = Array.from(blockedIPs.entries());
  for (const [, data] of entries) {
    if (data.expiresAt > now) activeBlocks++;
  }
  
  return {
    blockedIPs: activeBlocks,
    suspiciousTracking: suspiciousActivity.size,
    totalBlocked: blockedIPs.size,
  };
}
