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

// ==================== IP BLOCKING ====================
// Blocked IPs (in-memory store - persists until server restart)
const blockedIPs: Map<string, { reason: string; blockedAt: number; expiresAt: number }> = new Map();
const suspiciousActivity: Map<string, { count: number; firstSeen: number }> = new Map();

const BLOCK_DURATION = 5 * 60 * 1000; // 5 minute block (reduced from 1 hour)
const SUSPICIOUS_THRESHOLD = 50; // 50 suspicious requests = block (increased from 10)
const SUSPICIOUS_WINDOW = 5 * 60 * 1000; // 5 minute window

export function getBlockedIPs(): Array<{ ip: string; reason: string; blockedAt: number; expiresAt: number }> {
  const now = Date.now();
  const result: Array<{ ip: string; reason: string; blockedAt: number; expiresAt: number }> = [];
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

export function blockIP(ip: string, reason: string, durationMs: number = BLOCK_DURATION): void {
  blockedIPs.set(ip, {
    reason,
    blockedAt: Date.now(),
    expiresAt: Date.now() + durationMs,
  });
}

export function unblockIP(ip: string): boolean {
  return blockedIPs.delete(ip);
}

function recordSuspiciousActivity(ip: string, reason: string): void {
  const now = Date.now();
  const record = suspiciousActivity.get(ip);

  if (!record || now - record.firstSeen > SUSPICIOUS_WINDOW) {
    suspiciousActivity.set(ip, { count: 1, firstSeen: now });
    return;
  }

  record.count++;

  if (record.count >= SUSPICIOUS_THRESHOLD) {
    blockIP(ip, `Auto-blocked: ${reason} (${record.count} suspicious requests in ${SUSPICIOUS_WINDOW / 1000}s)`);
    suspiciousActivity.delete(ip);
    logAuditEvent({
      action: "ip_auto_blocked",
      details: { ip, reason, count: record.count },
      ipAddress: ip,
    }).catch(() => {});
  }
}

// ==================== XSS SANITIZATION ====================
const XSS_PATTERNS = [
  /<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi,
  /javascript:/gi,
  /on\w+\s*=/gi, // onclick=, onerror=, etc.
  /<iframe/gi,
  /<object/gi,
  /<embed/gi,
  /<link.*?href/gi,
  /data:text\/html/gi,
  /vbscript:/gi,
  /expression\s*\(/gi,
];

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
  /(--|#|\/\*|\*\/)/g, // SQL comments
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
  /\.\.\//g,
  /\.\.\\/, 
  /%2e%2e/gi,
  /%252e%252e/gi,
  /\.\.%2f/gi,
  /etc\/passwd/i,
  /etc\/shadow/i,
  /proc\/self/i,
  /windows\/system32/i,
];

function containsPathTraversal(value: string): boolean {
  return PATH_TRAVERSAL_PATTERNS.some(pattern => pattern.test(value));
}

// ==================== DEEP SCAN OBJECT ====================
function deepScanObject(obj: any, path: string = ""): { safe: boolean; threat?: string; location?: string } {
  if (obj === null || obj === undefined) return { safe: true };

  if (typeof obj === "string") {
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
      const result = deepScanObject(obj[i], `${path}[${i}]`);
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
      const result = deepScanObject(obj[key], `${path}.${key}`);
      if (!result.safe) return result;
    }
    return { safe: true };
  }

  return { safe: true };
}

// ==================== MAIN SECURITY MIDDLEWARE ====================
export function securityMiddleware(req: Request, res: Response, next: NextFunction): void {
  const ip = (req.headers["cf-connecting-ip"] as string) || req.socket.remoteAddress || "unknown";

  // 1. Check if IP is blocked
  const blockRecord = blockedIPs.get(ip);
  if (blockRecord) {
    if (blockRecord.expiresAt > Date.now()) {
      res.status(403).json({ 
        error: "تم حظر الوصول مؤقتاً بسبب نشاط مشبوه",
        retryAfter: Math.ceil((blockRecord.expiresAt - Date.now()) / 1000),
      });
      return;
    } else {
      blockedIPs.delete(ip);
    }
  }

  // 2. Check URL for path traversal
  if (containsPathTraversal(req.url)) {
    recordSuspiciousActivity(ip, "path_traversal_in_url");
    logAuditEvent({
      action: "security_blocked",
      details: { threat: "path_traversal", url: req.url },
      ipAddress: ip,
      userAgent: req.headers["user-agent"] || "",
    }).catch(() => {});
    res.status(400).json({ error: "طلب غير صالح" });
    return;
  }

  // 3. Check query parameters
  if (req.query) {
    const queryScan = deepScanObject(req.query, "query");
    if (!queryScan.safe) {
      recordSuspiciousActivity(ip, `${queryScan.threat}_in_query`);
      logAuditEvent({
        action: "security_blocked",
        details: { threat: queryScan.threat, location: queryScan.location, url: req.url },
        ipAddress: ip,
        userAgent: req.headers["user-agent"] || "",
      }).catch(() => {});
      res.status(400).json({ error: "طلب غير صالح" });
      return;
    }
  }

  // 4. Check request body (for POST/PUT/PATCH)
  if (req.body && typeof req.body === "object") {
    const bodyScan = deepScanObject(req.body, "body");
    if (!bodyScan.safe) {
      recordSuspiciousActivity(ip, `${bodyScan.threat}_in_body`);
      logAuditEvent({
        action: "security_blocked",
        details: { threat: bodyScan.threat, location: bodyScan.location, method: req.method, url: req.url },
        ipAddress: ip,
        userAgent: req.headers["user-agent"] || "",
      }).catch(() => {});
      res.status(400).json({ error: "طلب غير صالح - تم اكتشاف محتوى ضار" });
      return;
    }
  }

  // 5. Check for oversized payloads (additional layer beyond express.json limit)
  const contentLength = parseInt(req.headers["content-length"] || "0", 10);
  // SECURITY: Reduced from 10MB to 1MB for tRPC/API requests to prevent large payload attacks
  // that can cause DB errors and leak schema info. Image uploads have their own limit.
  const maxPayload = req.path.startsWith("/api/upload-image") ? 5 * 1024 * 1024 : 1 * 1024 * 1024;
  if (contentLength > maxPayload) {
    recordSuspiciousActivity(ip, "oversized_payload");
    res.status(413).json({ error: "حجم الطلب كبير جداً" });
    return;
  }

  // 6. Block suspicious user agents
  const userAgent = req.headers["user-agent"] || "";
  const suspiciousAgents = ["sqlmap", "nikto", "nmap", "masscan", "dirbuster", "gobuster", "wpscan", "burpsuite"];
  if (suspiciousAgents.some(agent => userAgent.toLowerCase().includes(agent))) {
    blockIP(ip, `Blocked scanner: ${userAgent.slice(0, 50)}`, 24 * 60 * 60 * 1000); // 24h block
    logAuditEvent({
      action: "scanner_blocked",
      details: { userAgent: userAgent.slice(0, 200), ip },
      ipAddress: ip,
    }).catch(() => {});
    res.status(403).json({ error: "Access denied" });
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
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
  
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
