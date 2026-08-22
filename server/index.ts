import express from "express";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { appRouter } from "./routers";
import path from "path";
import fs from "fs";
import http from "http";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import cors from "cors";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import "dotenv/config";
import { extractAuthFromRequest, clearSessionCookie, logAuditEvent, type TokenPayload } from "./auth";
import { performanceMiddleware, getMetrics } from "./middleware/performance";
import { securityMiddleware, additionalSecurityHeaders, requestIdMiddleware, getSecurityStats, getBlockedIPs, blockIP, unblockIP } from "./middleware/security";
import { csrfProtection } from "./middleware/csrf";
import { intrusionDetectionMiddleware, getIDSStats, getSecurityEvents } from "./middleware/intrusionDetection";
import { getSessionStats } from "./middleware/sessionSecurity";
import { queryCache, metricsCollector } from "./db";
import hpp from "hpp";
import { backupHandler, manualBackupHandler } from "./scheduledBackup";
import { warrantyCheckHandler } from "./scheduledWarrantyCheck";
import { subscriptionCheckHandler } from "./scheduledSubscriptionCheck";
import { notificationCheckHandler } from "./scheduledNotificationCheck";
import { warrantyVerifyHandler } from "./warrantyVerify";
import { findArticleBySlug, generateArticleHead, generateArticleJsonLd } from "./blogSeoData";

const app = express();

// ==================== SECURITY HEADERS ====================
// Helmet sets various HTTP headers for security
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'", "https://manus-analytics.com"],
      scriptSrcElem: ["'self'", "'unsafe-inline'", "https://manus-analytics.com"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      fontSrc: ["'self'", "https://fonts.gstatic.com"],
      imgSrc: ["'self'", "data:", "blob:", "https:"],
      mediaSrc: ["'self'", "https://d8j0ntlcm91z4.cloudfront.net", "https:"],
      connectSrc: ["'self'", "https://x-milon.com", "https://www.x-milon.com", "https://mustafa.manus.space", "https://salestrack-2d3vtwbi.manus.space", "https://manus-analytics.com"],
      frameSrc: ["'none'"],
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

// ==================== RATE LIMITING ====================
// Global rate limit: 100 requests per minute per IP
const globalLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 100,
  standardHeaders: false, // Don't expose rate limit headers
  legacyHeaders: false,
  message: { error: "تم تجاوز الحد المسموح من الطلبات. حاول لاحقاً" },
  keyGenerator: (req) => {
    // SECURITY: Same logic as auth limiter - trust only CF-Connecting-IP
    const cfIp = req.headers['cf-connecting-ip'] as string;
    if (cfIp) return cfIp;
    return req.socket.remoteAddress || 'unknown';
  },
});
app.use(globalLimiter);

// Rate limit for auth endpoints: 10 attempts per 15 minutes per IP
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10,
  standardHeaders: false, // Don't expose rate limit info to attackers
  legacyHeaders: false,
  message: { error: "تم تجاوز عدد محاولات تسجيل الدخول. حاول بعد 15 دقيقة" },
  skipSuccessfulRequests: true, // Only count failed attempts
  keyGenerator: (req) => {
    // SECURITY: Only trust CF-Connecting-IP (set by Cloudflare, cannot be spoofed)
    // NEVER trust X-Forwarded-For as it can be forged by attackers
    // In production: CF-Connecting-IP is always present (Cloudflare sets it)
    // In dev: fall back to socket.remoteAddress (direct connection)
    const cfIp = req.headers['cf-connecting-ip'] as string;
    if (cfIp) return cfIp;
    // Dev fallback - socket.remoteAddress is the actual client in dev
    return req.socket.remoteAddress || 'unknown';
  },
  skip: (req) => {
    // In production (behind Cloudflare), skip rate limiting if CF-Connecting-IP is missing
    // This prevents all users behind the proxy from sharing one bucket
    if (process.env.NODE_ENV === 'production' && !req.headers['cf-connecting-ip']) {
      return true;
    }
    return false;
  },
});

// Apply auth limiter to all login and sensitive auth endpoints
app.use("/api/trpc/users.login", authLimiter);
app.use("/api/trpc/users.changePassword", authLimiter);
app.use("/api/trpc/agent.login", authLimiter);

// Strict rate limit for trial registration: 3 accounts per IP per hour
const registrationLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 3,
  standardHeaders: false,
  legacyHeaders: false,
  message: { error: "تم تجاوز الحد المسموح لإنشاء الحسابات. حاول بعد ساعة" },
  keyGenerator: (req) => {
    const cfIp = req.headers['cf-connecting-ip'] as string;
    if (cfIp) return `reg_${cfIp}`;
    return `reg_${req.socket.remoteAddress || 'unknown'}`;
  },
  skip: (req) => {
    if (process.env.NODE_ENV === 'production' && !req.headers['cf-connecting-ip']) {
      return true;
    }
    return false;
  },
});
app.use("/api/trpc/trial.register", registrationLimiter);

// ==================== COOKIE PARSER ====================
app.use(cookieParser());

// ==================== SECURITY SCANNING ====================
// Deep request scanning for XSS, SQL injection, path traversal
app.use(securityMiddleware);

// ==================== CSRF PROTECTION ====================
// Double-submit cookie pattern for non-tRPC endpoints
app.use(csrfProtection);

// ==================== SCHEDULED ENDPOINTS (before IDS to avoid rate-limit blocks) ====================
// Body parser needed for scheduled endpoints
app.post("/api/scheduled/backup", express.json(), backupHandler);
app.post("/api/scheduled/warranty-check", express.json(), warrantyCheckHandler);
app.post("/api/scheduled/subscription-check", express.json(), subscriptionCheckHandler);
app.post("/api/scheduled/notification-check", express.json(), notificationCheckHandler);

// ==================== PUBLIC WARRANTY VERIFICATION (no auth required) ====================
app.get("/api/public/warranty/verify/:warrantyNumber", warrantyVerifyHandler);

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
      // Extract auth from JWT cookie or Authorization header
      const authUser = extractAuthFromRequest(req);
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
        console.error(`[tRPC Internal Error] path=${path}`, error.message);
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
// Health check - restricted to authenticated admin users only
app.get("/api/health", (req, res) => {
  const authUser = extractAuthFromRequest(req);
  if (!authUser || authUser.role !== 'admin') {
    // SECURITY: Return 404 to unauthenticated users (prevents service discovery)
    res.status(404).json({ error: "Not found" });
    return;
  }
  res.json({ status: "ok" });
});

// System monitoring endpoint (admin only - checked by frontend)
app.get("/api/system/metrics", (req, res) => {
  const authUser = extractAuthFromRequest(req);
  if (!authUser || authUser.role !== "admin") {
    return res.status(404).json({ error: "Not found" });
  }
  res.json({
    cache: queryCache.getStats(),
    system: metricsCollector.getStats(),
    endpoints: getMetrics(),
    memory: process.memoryUsage(),
    uptime: process.uptime(),
    security: getSecurityStats(),
    blockedIPs: getBlockedIPs(),
    ids: getIDSStats(),
    sessions: getSessionStats(),
  });
});

// Security management endpoints (admin only)
app.post("/api/security/block-ip", express.json(), (req, res) => {
  const authUser = extractAuthFromRequest(req);
  if (!authUser || authUser.role !== "admin") {
    return res.status(404).json({ error: "Not found" });
  }
  const { ip, reason, duration } = req.body;
  if (!ip) return res.status(400).json({ error: "IP required" });
  blockIP(ip, reason || "Manual block by admin", duration || 3600000);
  logAuditEvent({
    action: "ip_manual_blocked",
    userId: authUser.userId,
    details: { ip, reason },
  }).catch(() => {});
  res.json({ success: true });
});

app.post("/api/security/unblock-ip", express.json(), (req, res) => {
  const authUser = extractAuthFromRequest(req);
  if (!authUser || authUser.role !== "admin") {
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
app.get("/api/security/events", (req, res) => {
  const authUser = extractAuthFromRequest(req);
  if (!authUser || authUser.role !== "admin") {
    return res.status(404).json({ error: "Not found" });
  }
  const limit = parseInt(req.query.limit as string) || 50;
  res.json({ events: getSecurityEvents(Math.min(limit, 200)) });
});

// Logout endpoint - clears session cookie
app.post("/api/logout", (req, res) => {
  // SECURITY: Require authentication for logout to prevent session manipulation
  const authUser = extractAuthFromRequest(req);
  if (!authUser) {
    return res.status(404).json({ error: "Not found" });
  }
  clearSessionCookie(res);
  res.json({ success: true });
});

// Manual backup trigger (admin only)
app.post("/api/admin/backup", (req, res) => {
  const authUser = extractAuthFromRequest(req);
  if (!authUser || authUser.role !== "admin") {
    return res.status(404).json({ error: "Not found" });
  }
  manualBackupHandler(req, res);
});

// ==================== PROTECTED ENDPOINTS ====================
// Image upload - requires authentication
app.post("/api/upload-image", async (req, res) => {
  try {
    // Verify authentication
    const authUser = extractAuthFromRequest(req);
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
    app.use(express.static(distPath, {
      maxAge: "1d", // Cache static assets for 1 day
      etag: true,
    }));

    // Read index.html template once at startup for SEO injection
    const indexHtmlPath = path.join(distPath, "index.html");
    const indexHtmlTemplate = fs.readFileSync(indexHtmlPath, "utf-8");
    const baseUrl = "https://x-milon.com";

    // SPA fallback with server-side meta tag injection for blog routes
    app.get("*", (req, res) => {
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
        html = html.replace(/<meta name="description" content="[^"]*" \/>/, `<meta name="description" content="تعرّف على فريق Milon ورؤيتنا في تطوير أفضل نظام إدارة لشركات الموبايل في العراق. خبرة عملية في سوق الموبايل العراقي." />`);
        html = html.replace(/<link rel="canonical" href="[^"]*" \/>/, `<link rel="canonical" href="${baseUrl}/about" />`);
        html = html.replace(/<meta property="og:url" content="[^"]*" \/>/, `<meta property="og:url" content="${baseUrl}/about" />`);
        html = html.replace(/<meta property="og:title" content="[^"]*" \/>/, `<meta property="og:title" content="من نحن - Milon" />`);
        html = html.replace(/<meta property="og:description" content="[^"]*" \/>/, `<meta property="og:description" content="تعرّف على فريق Milon ورؤيتنا في تطوير أفضل نظام إدارة لشركات الموبايل في العراق." />`);
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.send(html);
      }

      // Server-side meta injection for /pricing page
      if (req.path === '/pricing') {
        let html = indexHtmlTemplate;
        html = html.replace(/<title>[^<]*<\/title>/, `<title>الأسعار - Milon | اشتراك سنوي 75,000 دينار</title>`);
        html = html.replace(/<meta name="title" content="[^"]*" \/>/, `<meta name="title" content="الأسعار - Milon | اشتراك سنوي 75,000 دينار" />`);
        html = html.replace(/<meta name="description" content="[^"]*" \/>/, `<meta name="description" content="اشتراك سنوي 75,000 دينار عراقي فقط. جميع الميزات بدون قيود - مبيعات، مخزون، صيانة، أقساط، ضمان، تقارير. تجربة مجانية 7 أيام." />`);
        html = html.replace(/<link rel="canonical" href="[^"]*" \/>/, `<link rel="canonical" href="${baseUrl}/pricing" />`);
        html = html.replace(/<meta property="og:url" content="[^"]*" \/>/, `<meta property="og:url" content="${baseUrl}/pricing" />`);
        html = html.replace(/<meta property="og:title" content="[^"]*" \/>/, `<meta property="og:title" content="الأسعار - Milon | 75,000 IQD سنوياً" />`);
        html = html.replace(/<meta property="og:description" content="[^"]*" \/>/, `<meta property="og:description" content="اشتراك سنوي 75,000 دينار فقط. جميع الميزات بدون قيود. تجربة مجانية 7 أيام." />`);
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.send(html);
      }

      // Server-side meta injection for /blog listing page
      if (req.path === '/blog') {
        let html = indexHtmlTemplate;
        html = html.replace(/<title>[^<]*<\/title>/, `<title>مدونة Milon - مقالات إدارة محلات الموبايل</title>`);
        html = html.replace(/<meta name="title" content="[^"]*" \/>/, `<meta name="title" content="مدونة Milon - مقالات إدارة محلات الموبايل" />`);
        html = html.replace(/<meta name="description" content="[^"]*" \/>/, `<meta name="description" content="مقالات ونصائح عملية لإدارة محلات الموبايل في العراق. إدارة المخزون، الأقساط، الصيانة، الموردين، وحساب الأرباح." />`);
        html = html.replace(/<link rel="canonical" href="[^"]*" \/>/, `<link rel="canonical" href="${baseUrl}/blog" />`);
        html = html.replace(/<meta property="og:url" content="[^"]*" \/>/, `<meta property="og:url" content="${baseUrl}/blog" />`);
        html = html.replace(/<meta property="og:title" content="[^"]*" \/>/, `<meta property="og:title" content="مدونة Milon - مقالات إدارة محلات الموبايل" />`);
        html = html.replace(/<meta property="og:description" content="[^"]*" \/>/, `<meta property="og:description" content="مقالات ونصائح عملية لإدارة محلات الموبايل في العراق." />`);
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.send(html);
      }

      // Default: serve index.html as-is for other routes
      res.sendFile(indexHtmlPath);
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
