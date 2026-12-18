import express from "express";
import { loadInitialHtml } from "./initialHtml";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { appRouter } from "./routers";
import path from "path";
import fs from "fs";
import http from "http";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import cors from "cors";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { resolveClientAddress } from "./clientAddress";
import "dotenv/config";
import { extractAuthFromRequest, clearSessionCookie, logAuditEvent, resolveLiveUserPrincipal, revokeSession, type TokenPayload } from "./auth";
import { AUTH_STATE_ANONYMOUS, AUTH_STATE_HEADER } from "../shared/sessionExpiry";
import { performanceMiddleware, getMetrics } from "./middleware/performance";
import { createSystemMonitoringHandler } from "./systemMonitoring";
import { securityMiddleware, additionalSecurityHeaders, requestIdMiddleware, getSecurityStats, getBlockedIPs, blockIP, unblockIP } from "./middleware/security";
import { csrfProtection } from "./middleware/csrf";
import { scheduledTaskAuth } from "./middleware/scheduledTaskAuth";
import { intrusionDetectionMiddleware, getIDSStats, getSecurityEvents } from "./middleware/intrusionDetection";
import { sendApiRejection } from "./middleware/apiErrorResponse";
import { createRequestPrincipalMiddleware } from "./middleware/requestPrincipal";
import { createApiBudgetLimiter, createSignedInIpCeiling } from "./middleware/apiBudget";
import { getCachedPresign, rememberPresign, redirectMaxAgeSeconds } from "./storagePresignCache";
import { getSessionStats } from "./middleware/sessionSecurity";
import { pool, queryCache, metricsCollector } from "./db";
import hpp from "hpp";
import { backupHandler, manualBackupHandler, restoreDrillHandler } from "./scheduledBackup";
import { warrantyCheckHandler } from "./scheduledWarrantyCheck";
import { subscriptionCheckHandler } from "./scheduledSubscriptionCheck";
import { notificationCheckHandler } from "./scheduledNotificationCheck";
import { warrantyVerifyHandler } from "./warrantyVerify";
import { maintenanceSlaCheckHandler } from "./maintenanceSlaService";
import { findArticleBySlug, generateArticleHead, generateArticleJsonLd } from "./blogSeoData";
import { installBoosthisServer } from "./boosthis";
import { PUBLIC_HTML_CACHE_CONTROL, setPublicStaticHeaders } from "./publicHtmlCache";
import { retirePublicPricingPage } from "./publicPricingRetirement";
import { retireStoreAdminPage } from "./staffAdminUrlRetirement";

const app = express();
installBoosthisServer(app);

async function requireLiveHttpPrincipal(req: express.Request): Promise<TokenPayload | null> {
  const token = extractAuthFromRequest(req);
  if (!token) return null;
  try {
    return await resolveLiveUserPrincipal(token);
  } catch {
    // Express 4 does not forward rejected async route handlers by default.
    // Deny access if the live account cannot be verified.
    console.error("[Auth] Live HTTP principal could not be verified");
    return null;
  }
}

async function requireLiveHttpAdmin(req: express.Request): Promise<TokenPayload | null> {
  const principal = await requireLiveHttpPrincipal(req);
  return principal?.role === "admin" ? principal : null;
}

// ==================== SECURITY HEADERS ====================
// Helmet sets various HTTP headers for security
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      // The owner's store-location map (Leaflet, bundled) needs no third-party script; its
      // OpenStreetMap tiles are images (img-src https:) and place search runs on the server.
      scriptSrc: ["'self'", "'unsafe-inline'", "https://manus-analytics.com"],
      scriptSrcElem: ["'self'", "'unsafe-inline'", "https://manus-analytics.com"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      // Self-contained export documents embed the existing Cairo font, not a remote font.
      fontSrc: ["'self'", "data:", "https://fonts.gstatic.com"],
      imgSrc: ["'self'", "data:", "blob:", "https:"],
      mediaSrc: ["'self'", "https://d8j0ntlcm91z4.cloudfront.net", "https:"],
      // /manus-storage redirects uploaded store/official logos to this exact CORS-enabled
      // storage distribution. img-src does not authorize the export's credential-free fetch.
      // This SPA retains its document CSP across routes: do not use page-only headers or
      // broaden connect-src to all HTTPS/CloudFront hosts.
      connectSrc: ["'self'", "https://x-milon.com", "https://www.x-milon.com", "https://mustafa.manus.space", "https://salestrack-2d3vtwbi.manus.space", "https://manus-analytics.com", "https://www.boosthis.com", "https://d36hbw14aib5lz.cloudfront.net"],
      // PDF capture uses a same-origin about:blank document; external frames remain blocked.
      frameSrc: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      upgradeInsecureRequests: [],
    },
  },
  crossOriginEmbedderPolicy: false,
  crossOriginResourcePolicy: { policy: "cross-origin" },
}));

// Remove infrastructure headers that leak hosting info
app.use((req, res, next) => {
  res.removeHeader("x-powered-by");
  res.removeHeader("x-railway-edge");
  res.removeHeader("x-railway-request-id");
  res.removeHeader("x-hikari-trace");
  // Set onHeaders to strip headers added later in the pipeline
  const originalWriteHead = res.writeHead.bind(res);
  res.writeHead = function(statusCode: number, ...args: any[]) {
    res.removeHeader("x-railway-edge");
    res.removeHeader("x-railway-request-id");
    res.removeHeader("x-hikari-trace");
    res.removeHeader("x-powered-by");
    return originalWriteHead(statusCode, ...args);
  } as any;
  next();
});

// Additional security headers
app.use(additionalSecurityHeaders);

// Request ID for tracing
app.use(requestIdMiddleware);
retireStoreAdminPage(app);

// HTTP Parameter Pollution protection
app.use(hpp());

// ==================== CORS ====================
app.use(cors({
  origin: process.env.NODE_ENV === "production" 
    ? [process.env.APP_URL || ""].filter(Boolean)
    : true, // Allow all in development
  credentials: true, // Allow cookies
  methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "x-csrf-token"],
}));

// ==================== COOKIE PARSER ====================
// Parsed before the API budget so a signed session can be recognised there.
app.use(cookieParser());

// ==================== REQUEST PRINCIPAL ====================
// Signature-only check of the session token (no database). Used solely to put
// each signed-in user in their own traffic budget; procedures still
// authenticate every call through tRPC context and live principal checks.
app.use("/api", createRequestPrincipalMiddleware(extractAuthFromRequest));

// ==================== RATE LIMITING ====================
// API-wide budget: per signed-in user, per IP for anonymous traffic. Static
// frontend modules never consume it. See server/middleware/apiBudget.ts.
const globalLimiter = createApiBudgetLimiter();
app.use("/api", globalLimiter);
app.use("/api", createSignedInIpCeiling());

// Rate limit for auth endpoints: 10 attempts per 15 minutes per IP
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  standardHeaders: false, // Don't expose rate limit info to attackers
  legacyHeaders: false,
  skipSuccessfulRequests: true, // Only count failed attempts
  handler: (req, res) => {
    sendApiRejection(req, res, {
      status: 429,
      code: "TOO_MANY_REQUESTS",
      message: "تم تجاوز عدد محاولات تسجيل الدخول. حاول بعد 15 دقيقة",
      retryAfterSeconds: 15 * 60,
    });
  },
  // SEC-01: the verified client address (CF-Connecting-IP only from a trusted proxy peer, otherwise
  // the socket address). A request without the header is no longer skipped; an address that is only
  // a shared proxy gets its own wider bucket so unrelated users are not blocked together.
  max: (req) => (resolveClientAddress(req).attributed ? 10 : 200),
  keyGenerator: (req) => {
    const address = resolveClientAddress(req);
    return `${address.attributed ? "client" : "shared-proxy"}:${address.ip}`;
  },
  validate: { keyGeneratorIpFallback: false },
});

// Apply auth limiter to all login and sensitive auth endpoints
app.use("/api/trpc/users.login", authLimiter);
app.use("/api/trpc/users.changePassword", authLimiter);
app.use("/api/trpc/agent.login", authLimiter);

// ==================== SECURITY SCANNING ====================
// Deep request scanning for XSS, SQL injection, path traversal
app.use(securityMiddleware);

// ==================== CSRF PROTECTION ====================
// Double-submit cookie pattern for non-tRPC endpoints
app.use(csrfProtection);

// ==================== SCHEDULED ENDPOINTS ====================
// Every periodic request is HMAC-authenticated before its handler can read or
// mutate business data. This intentionally runs before IDS rate accounting.
const scheduledJson = express.json({ limit: "16kb" });
app.post("/api/scheduled/backup", scheduledJson, scheduledTaskAuth, backupHandler);
app.post("/api/scheduled/backup-restore-drill", scheduledJson, scheduledTaskAuth, restoreDrillHandler);
app.post("/api/scheduled/warranty-check", scheduledJson, scheduledTaskAuth, warrantyCheckHandler);
app.post("/api/scheduled/subscription-check", scheduledJson, scheduledTaskAuth, subscriptionCheckHandler);
app.post("/api/scheduled/notification-check", scheduledJson, scheduledTaskAuth, notificationCheckHandler);
app.post("/api/scheduled/maintenance-sla-check", scheduledJson, scheduledTaskAuth, maintenanceSlaCheckHandler);

// ==================== PUBLIC WARRANTY VERIFICATION (no auth required) ====================
const warrantyVerifyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: (req) => (resolveClientAddress(req).attributed ? 20 : 400),
  standardHeaders: false,
  legacyHeaders: false,
  message: { success: false, verified: false, error: "تعذر التحقق من رقم الضمان" },
  keyGenerator: req => {
    const address = resolveClientAddress(req);
    return `${address.attributed ? "client" : "shared-proxy"}:${address.ip}`;
  },
  validate: { keyGeneratorIpFallback: false },
});
app.get("/api/public/warranty/verify/:warrantyNumber", warrantyVerifyLimiter, warrantyVerifyHandler);

// ==================== INTRUSION DETECTION ====================
// Monitor for DDoS, API abuse, and data exfiltration
app.use(intrusionDetectionMiddleware);

// ==================== REQUEST TIMEOUT ====================
app.use((req, res, next) => {
  req.setTimeout(30000); // 30 seconds
  res.setTimeout(30000);
  next();
});

// ==================== TRUST PROXY ====================
// Required for rate limiting behind reverse proxy
// SECURITY: Do NOT use trust proxy - we read CF-Connecting-IP directly
// app.set("trust proxy", 1); // Removed: req.ip reads X-Forwarded-For which is spoofable

// ==================== PERFORMANCE MONITORING ====================
app.use(performanceMiddleware);
app.use((req, res, next) => {
  metricsCollector.recordRequest();
  res.on('finish', () => {
    if (res.statusCode >= 400) metricsCollector.recordError();
  });
  next();
});

// ==================== tRPC MIDDLEWARE ====================
app.use(
  "/api/trpc",
  createExpressMiddleware({
    router: appRouter,
    createContext: ({ req, res }) => {
      if (req.path.slice(1).split(",").some(part => part.startsWith("customerDirectory."))) {
        res.setHeader("Cache-Control", "private, no-store");
        res.vary("Cookie");
        res.vary("Authorization");
      }
      // Extract auth from JWT cookie or Authorization header
      const authUser = extractAuthFromRequest(req);
      // Session-expiry signal (shared/sessionExpiry.ts): set from the cookie
      // alone, identically for every path, so it never reveals which routes
      // exist. The browser uses it to send an expired session to /login.
      if (!authUser) res.setHeader(AUTH_STATE_HEADER, AUTH_STATE_ANONYMOUS);
      return {
        req,
        res,
        user: authUser, // null if not authenticated
      };
    },
    onError({ error, path }) {
      // SECURITY: Always strip stack traces from error objects
      // They are logged to console above but never sent to clients
      error.stack = '';
      
      // SECURITY: Mask internal/database error messages to prevent SQL query exposure
      // Only log the real error server-side, never send to client
      if (error.code === 'INTERNAL_SERVER_ERROR' || 
          error.message?.includes('Failed query') ||
          error.message?.includes('insert into') ||
          error.message?.includes('select ') ||
          error.message?.includes('update ') ||
          error.message?.includes('delete from')) {
        console.error(`[tRPC Internal Error] path=${path}`, path?.startsWith("customerDirectory.") ? "Customer directory operation failed" : error.message);
        error.message = 'حدث خطأ داخلي في الخادم';
      }
    },
    responseMeta({ errors, ctx, paths }) {
      // SECURITY: Return 404 HTTP status for unauthenticated requests to protected routes
      // This prevents API enumeration by making all routes look like they don't exist
      // EXCEPTION: public auth endpoints (login/logout) keep their real status codes
      const isPublicAuthPath = (paths ?? []).some(p => /(^|\.)(login|logout)$/.test(p));
      const isUnauthenticated = !ctx || !(ctx as any).user;
      if (errors.length > 0 && isUnauthenticated && !isPublicAuthPath) {
        const hasAuthError = errors.some(e => e.code === 'UNAUTHORIZED' || e.code === 'NOT_FOUND');
        if (hasAuthError) {
          return { status: 404 };
        }
      }
      return {};
    },
  })
);

// ==================== BODY PARSERS ====================
// Body parser for non-tRPC routes with strict limits
app.use(express.json({ limit: '5mb' })); // Reduced from 10mb
app.use(express.urlencoded({ limit: '5mb', extended: true }));



// ==================== HEALTH ENDPOINT ====================
// Hosting platforms need an unauthenticated, low-information 200 response to
// determine whether the service is live. Detailed metrics remain admin-only.
const healthHandler = (_req: express.Request, res: express.Response) => {
  res.status(200).json({ status: "ok" });
};
app.get("/api/health", healthHandler);
app.get("/healthz", healthHandler);

let readinessCache: { checkedAt: number; ready: boolean } | null = null;
const readinessHandler = async (_req: express.Request, res: express.Response) => {
  const now = Date.now();
  if (!readinessCache || now - readinessCache.checkedAt > 5_000) {
    try {
      await pool.query({ sql: "SELECT 1", timeout: 1_500 });
      readinessCache = { checkedAt: now, ready: true };
    } catch {
      readinessCache = { checkedAt: now, ready: false };
    }
  }
  return res.status(readinessCache.ready ? 200 : 503).json({
    status: readinessCache.ready ? "ready" : "unavailable",
  });
};
app.get("/readyz", readinessHandler);

// System monitoring endpoint (admin only - checked by frontend)
app.get("/api/system/metrics", createSystemMonitoringHandler({
  authorize: req => requireLiveHttpAdmin(req),
  sources: {
    cache: () => queryCache.getStats(),
    system: () => metricsCollector.getStats(),
    endpoints: getMetrics,
    memory: () => process.memoryUsage(),
    uptime: () => process.uptime(),
  },
}));

// Security management endpoints (admin only)
app.post("/api/security/block-ip", express.json(), async (req, res) => {
  const authUser = await requireLiveHttpAdmin(req);
  if (!authUser) {
    return res.status(404).json({ error: "Not found" });
  }
  const { ip, reason, duration } = req.body;
  if (!ip) return res.status(400).json({ error: "IP required" });
  blockIP(ip, reason || "Manual block by admin", duration || 3600000, { manual: true });
  logAuditEvent({
    action: "ip_manual_blocked",
    userId: authUser.userId,
    details: { ip, reason },
  }).catch(() => {});
  res.json({ success: true });
});

app.post("/api/security/unblock-ip", express.json(), async (req, res) => {
  const authUser = await requireLiveHttpAdmin(req);
  if (!authUser) {
    return res.status(404).json({ error: "Not found" });
  }
  const { ip } = req.body;
  if (!ip) return res.status(400).json({ error: "IP required" });
  const removed = unblockIP(ip);
  logAuditEvent({
    action: "ip_unblocked",
    userId: authUser.userId,
    details: { ip },
  }).catch(() => {});
  res.json({ success: true, removed });
});

// Security events log (admin only)
app.get("/api/security/events", async (req, res) => {
  const authUser = await requireLiveHttpAdmin(req);
  if (!authUser) {
    return res.status(404).json({ error: "Not found" });
  }
  const limit = parseInt(req.query.limit as string) || 50;
  res.json({ events: getSecurityEvents(Math.min(limit, 200)) });
});

// Logout endpoint - clears session cookie
app.post("/api/logout", async (req, res) => {
  // SECURITY: Require authentication for logout to prevent session manipulation
  const token = extractAuthFromRequest(req);
  let authUser: TokenPayload | null = null;
  try {
    authUser = token ? await resolveLiveUserPrincipal(token) : null;
  } catch {
    return res.status(503).json({ error: "Session verification unavailable" });
  }
  if (!token || !authUser) {
    return res.status(404).json({ error: "Not found" });
  }
  try {
    await revokeSession(token);
  } catch {
    return res.status(503).json({ error: "Session revocation unavailable" });
  }
  clearSessionCookie(res);
  res.json({ success: true });
});

// Manual backup trigger (admin only)
app.post("/api/admin/backup", async (req, res) => {
  const authUser = await requireLiveHttpAdmin(req);
  if (!authUser) {
    return res.status(404).json({ error: "Not found" });
  }
  manualBackupHandler(req, res);
});

// ==================== PROTECTED ENDPOINTS ====================
// Image upload - requires authentication
app.post("/api/upload-image", async (req, res) => {
  try {
    // Verify authentication
    const authUser = await requireLiveHttpPrincipal(req);
    if (!authUser) {
      return res.status(404).json({ error: "Not found" });
    }

    const { base64, filename, contentType } = req.body;
    if (!base64 || !filename) {
      return res.status(400).json({ error: "Missing base64 or filename" });
    }

    // Validate file size (max 5MB base64 = ~3.75MB actual)
    if (base64.length > 5 * 1024 * 1024) {
      return res.status(413).json({ error: "حجم الملف كبير جداً (الحد الأقصى 5MB)" });
    }

    // Validate content type
    const allowedTypes = ["image/jpeg", "image/png", "image/webp", "image/gif"];
    const mime = contentType || "image/jpeg";
    if (!allowedTypes.includes(mime)) {
      return res.status(400).json({ error: "نوع الملف غير مدعوم" });
    }

    const forgeBaseUrl = (process.env.BUILT_IN_FORGE_API_URL || "").replace(/\/+$/, "");
    const forgeKey = process.env.BUILT_IN_FORGE_API_KEY;
    
    if (!forgeBaseUrl || !forgeKey) {
      return res.status(500).json({ error: "Storage not configured" });
    }
    
    // Upload to Forge storage using presigned URL
    const buffer = Buffer.from(base64, "base64");
    const sanitizedFilename = filename.replace(/[^a-zA-Z0-9._-]/g, "_");
    const key = `product-images/${authUser.storeId}/${Date.now()}-${sanitizedFilename}`;
    
    // Step 1: Get presigned PUT URL
    const presignUrl = new URL("v1/storage/presign/put", forgeBaseUrl + "/");
    presignUrl.searchParams.set("path", key);
    presignUrl.searchParams.set("contentType", mime);
    
    const presignResp = await fetch(presignUrl.toString(), {
      headers: { Authorization: `Bearer ${forgeKey}` },
    });
    
    if (!presignResp.ok) {
      const errText = await presignResp.text();
      console.error("[Upload] Presign error:", presignResp.status, errText);
      return res.status(502).json({ error: "Upload failed - presign" });
    }
    
    const { url: putUrl } = await presignResp.json() as { url: string };
    
    // Step 2: Upload file to S3 using presigned URL
    const uploadResp = await fetch(putUrl, {
      method: "PUT",
      headers: { "Content-Type": mime },
      body: buffer,
    });
    
    if (!uploadResp.ok) {
      console.error("[Upload] S3 PUT error:", uploadResp.status);
      return res.status(502).json({ error: "Upload failed - s3" });
    }
    
    // Log the upload
    await logAuditEvent({
      userId: authUser.userId,
      storeId: authUser.storeId,
      action: "file_upload",
      resource: "image",
      details: { filename: sanitizedFilename, key },
    });
    
    // Return the /manus-storage/ path which is proxied to get a signed read URL
    const storagePath = `/manus-storage/${key}`;
    res.json({ url: storagePath, key });
  } catch (error: any) {
    console.error("[Upload] Error:", error.message);
    res.status(500).json({ error: "Upload failed" });
  }
});

// ==================== STORAGE PROXY ====================
// Proxy /manus-storage/ paths to get presigned S3 URLs (works in both dev and production)
app.get("/manus-storage/*", async (req, res) => {
  try {
    const key = req.path.replace(/^\/manus-storage\//, "");
    if (!key) {
      return res.status(400).json({ error: "Missing storage key" });
    }
    // Encrypted database backups are server-only. They are downloaded by the
    // authenticated restore verifier directly through the storage service.
    // Normalise before the check so "%2D", "//" or case tricks cannot reach a private key.
    let normalizedKey = key;
    try { normalizedKey = decodeURIComponent(key); } catch { return res.status(404).json({ error: "Not found" }); }
    normalizedKey = normalizedKey.replace(/^\/+/, "").toLowerCase();
    if (["backups/", "maintenance-private/", "attendance-private/", "customer-purchase-private/"].some(prefix => normalizedKey.startsWith(prefix))) {
      return res.status(404).json({ error: "Not found" });
    }

    // Reuse a still-valid signed URL: saves a presign round trip per image and
    // lets the browser keep the image cached instead of re-downloading it under
    // a new signature on every page.
    const cached = getCachedPresign(key);
    if (cached) {
      res.setHeader("Cache-Control", `private, max-age=${redirectMaxAgeSeconds(cached.remainingMs)}`);
      return res.redirect(307, cached.url);
    }

    const forgeBaseUrl = (process.env.BUILT_IN_FORGE_API_URL || "").replace(/\/+$/, "");
    const forgeKey = process.env.BUILT_IN_FORGE_API_KEY;

    if (!forgeBaseUrl || !forgeKey) {
      return res.status(500).json({ error: "Storage not configured" });
    }

    const forgeUrl = new URL("v1/storage/presign/get", forgeBaseUrl + "/");
    forgeUrl.searchParams.set("path", key);

    const forgeResp = await fetch(forgeUrl.toString(), {
      headers: { Authorization: `Bearer ${forgeKey}` },
    });

    if (!forgeResp.ok) {
      return res.status(502).json({ error: "Storage backend error" });
    }

    const { url } = (await forgeResp.json()) as { url: string };
    if (!url) {
      return res.status(502).json({ error: "Empty signed URL" });
    }

    // Redirect to the presigned S3 URL
    const reuseMs = rememberPresign(key, url);
    res.setHeader("Cache-Control", reuseMs > 0 ? `private, max-age=${redirectMaxAgeSeconds(reuseMs)}` : "no-store");
    res.redirect(307, url);
  } catch (error: any) {
    console.error("[Storage Proxy] Error:", error.message);
    res.status(502).json({ error: "Storage proxy error" });
  }
});

// ==================== SERVER SETUP ====================
const PORT = process.env.PORT || 3001;
const VITE_PORT = 3000;
const isDev = process.env.NODE_ENV !== "production";

if (isDev) {
  // In development, proxy all non-API requests to Vite dev server
  app.use((req, res) => {
    const options: http.RequestOptions = {
      hostname: "localhost",
      port: VITE_PORT,
      path: req.url,
      method: req.method,
      headers: req.headers,
    };

    const proxyReq = http.request(options, (proxyRes) => {
      res.writeHead(proxyRes.statusCode || 200, proxyRes.headers);
      proxyRes.pipe(res, { end: true });
    });

    proxyReq.on("error", (err) => {
      console.error("[Proxy] Error proxying to Vite:", err.message);
      res.status(502).send("Vite dev server not available");
    });

    req.pipe(proxyReq, { end: true });
  });
} else {
  // In production, serve static files from dist/public
  const distPath = path.resolve(import.meta.dirname, "../dist/public");
  if (fs.existsSync(distPath)) {
    // Retired public URLs must return a real non-indexable response, not SPA 200.
    app.use(retirePublicPricingPage);
    // Vite writes every JS/CSS chunk under /assets with a content hash in its
    // name, so those files never change: cache them for a year without
    // revalidation. Other public files keep the short 1-day cache, and the HTML
    // shell is always revalidated so a new release is picked up immediately.
    app.use("/assets", express.static(path.join(distPath, "assets"), {
      maxAge: "365d",
      immutable: true,
      etag: true,
      fallthrough: false,
    }));
    app.use(express.static(distPath, {
      index: false,
      maxAge: "1d", // Cache static assets for 1 day
      etag: true,
      setHeaders: setPublicStaticHeaders,
    }));

    // Read index.html template once at startup for SEO injection
    const indexHtmlPath = path.join(distPath, "index.html");
    const renderShell = loadInitialHtml(fs.readFileSync(indexHtmlPath, "utf-8"), distPath);
    const indexHtmlTemplate = renderShell("/blog");
    const baseUrl = "https://x-milon.com";

    // SPA fallback with server-side meta tag injection for blog routes
    app.get("*", (req, res) => {
      res.setHeader("Cache-Control", PUBLIC_HTML_CACHE_CONTROL);
      // Check if this is a blog article route
      const blogMatch = req.path.match(/^\/blog\/([a-z0-9-]+)$/);
      if (blogMatch) {
        const slug = blogMatch[1];
        const article = findArticleBySlug(slug);
        if (article) {
          // Inject article-specific meta tags into the HTML head
          const articleHead = generateArticleHead(article, baseUrl);
          const articleJsonLd = generateArticleJsonLd(article, baseUrl);
          
          // Replace the default title and meta tags with article-specific ones
          let html = indexHtmlTemplate;
          // Replace title
          html = html.replace(
            /<title>[^<]*<\/title>/,
            `<title>${article.title} | Milon</title>`
          );
          // Replace meta name="title"
          html = html.replace(
            /<meta name="title" content="[^"]*" \/>/,
            `<meta name="title" content="${article.title} | Milon" />`
          );
          // Replace meta description
          html = html.replace(
            /<meta name="description" content="[^"]*" \/>/,
            `<meta name="description" content="${article.description}" />`
          );
          // Replace canonical URL
          html = html.replace(
            /<link rel="canonical" href="[^"]*" \/>/,
            `<link rel="canonical" href="${baseUrl}/blog/${slug}" />`
          );
          // Replace OG tags
          html = html.replace(
            /<meta property="og:type" content="[^"]*" \/>/,
            `<meta property="og:type" content="article" />`
          );
          html = html.replace(
            /<meta property="og:url" content="[^"]*" \/>/,
            `<meta property="og:url" content="${baseUrl}/blog/${slug}" />`
          );
          html = html.replace(
            /<meta property="og:title" content="[^"]*" \/>/,
            `<meta property="og:title" content="${article.title}" />`
          );
          html = html.replace(
            /<meta property="og:description" content="[^"]*" \/>/,
            `<meta property="og:description" content="${article.description}" />`
          );
          // Replace Twitter tags
          html = html.replace(
            /<meta name="twitter:url" content="[^"]*" \/>/,
            `<meta name="twitter:url" content="${baseUrl}/blog/${slug}" />`
          );
          html = html.replace(
            /<meta name="twitter:title" content="[^"]*" \/>/,
            `<meta name="twitter:title" content="${article.title}" />`
          );
          html = html.replace(
            /<meta name="twitter:description" content="[^"]*" \/>/,
            `<meta name="twitter:description" content="${article.description}" />`
          );
          // Inject article JSON-LD before closing </head>
          html = html.replace(
            '</head>',
            `${articleJsonLd}\n  </head>`
          );
          
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          return res.send(html);
        }
      }

      // Server-side meta injection for /about page
      if (req.path === '/about') {
        let html = indexHtmlTemplate;
        html = html.replace(/<title>[^<]*<\/title>/, `<title>من نحن - Milon | نظام إدارة شركات الموبايل</title>`);
        html = html.replace(/<meta name="title" content="[^"]*" \/>/, `<meta name="title" content="من نحن - Milon | نظام إدارة شركات الموبايل" />`);
        html = html.replace(/<meta name="description" content="[^"]*" \/>/, `<meta name="description" content="تعرّف على فريق Milon ورؤيتنا في تطوير أفضل نظام إدارة لشركات الموبايل. خبرة عملية في سوق الموبايل العراقي." />`);
        html = html.replace(/<link rel="canonical" href="[^"]*" \/>/, `<link rel="canonical" href="${baseUrl}/about" />`);
        html = html.replace(/<meta property="og:url" content="[^"]*" \/>/, `<meta property="og:url" content="${baseUrl}/about" />`);
        html = html.replace(/<meta property="og:title" content="[^"]*" \/>/, `<meta property="og:title" content="من نحن - Milon" />`);
        html = html.replace(/<meta property="og:description" content="[^"]*" \/>/, `<meta property="og:description" content="تعرّف على فريق Milon ورؤيتنا في تطوير أفضل نظام إدارة لشركات الموبايل." />`);
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.send(html);
      }

      // Server-side meta injection for /blog listing page
      if (req.path === '/blog') {
        let html = indexHtmlTemplate;
        html = html.replace(/<title>[^<]*<\/title>/, `<title>مدونة Milon - مقالات إدارة محلات الموبايل</title>`);
        html = html.replace(/<meta name="title" content="[^"]*" \/>/, `<meta name="title" content="مدونة Milon - مقالات إدارة محلات الموبايل" />`);
        html = html.replace(/<meta name="description" content="[^"]*" \/>/, `<meta name="description" content="مقالات ونصائح عملية لإدارة محلات الموبايل. إدارة المخزون، الأقساط، الصيانة، الموردين، وحساب الأرباح." />`);
        html = html.replace(/<link rel="canonical" href="[^"]*" \/>/, `<link rel="canonical" href="${baseUrl}/blog" />`);
        html = html.replace(/<meta property="og:url" content="[^"]*" \/>/, `<meta property="og:url" content="${baseUrl}/blog" />`);
        html = html.replace(/<meta property="og:title" content="[^"]*" \/>/, `<meta property="og:title" content="مدونة Milon - مقالات إدارة محلات الموبايل" />`);
        html = html.replace(/<meta property="og:description" content="[^"]*" \/>/, `<meta property="og:description" content="مقالات ونصائح عملية لإدارة محلات الموبايل." />`);
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.send(html);
      }

      // Default: serve index.html as-is for other routes (no SEO rewriting).
      // Only resource hints vary; the HTML shell is always revalidated.
      res.type("html").send(renderShell(req.path));
    });
  }
}

// Configure server for high concurrency
const server = app.listen(PORT, () => {
  console.log(`[Server] Running on port ${PORT}`);
  console.log(`[Security] Helmet headers enabled`);
  console.log(`[Security] CORS configured`);
  console.log(`[Security] Rate limiting: 200 req/min global, 10 req/15min auth`);
  console.log(`[Security] JWT + httpOnly cookies enabled`);
  if (isDev) {
    console.log(`[Dev] Proxying frontend requests to Vite on port ${VITE_PORT}`);
  }
});

// Keep-alive timeout for load balancers
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;

// Graceful shutdown
process.on('SIGTERM', () => {
  console.log('SIGTERM received, shutting down gracefully...');
  server.close(() => {
    console.log('Server closed');
    process.exit(0);
  });
});

// Handle uncaught exceptions
process.on('uncaughtException', (error) => {
  console.error('Uncaught Exception:', error);
  // Log to audit
  logAuditEvent({
    action: 'server_crash',
    resource: 'system',
    details: { error: error.message, stack: error.stack?.slice(0, 500) },
  }).catch(() => {});
  process.exit(1);
});

// Handle unhandled promise rejections
process.on('unhandledRejection', (reason: any) => {
  console.error('Unhandled Rejection:', reason);
  logAuditEvent({
    action: 'unhandled_rejection',
    resource: 'system',
    details: { reason: String(reason)?.slice(0, 500) },
  }).catch(() => {});
});

export { appRouter };
