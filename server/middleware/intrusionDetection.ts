/**
 * Intrusion Detection System (IDS)
 * 
 * Monitors and detects:
 * 1. Rapid-fire requests (DDoS patterns)
 * 2. Credential stuffing attacks
 * 3. API abuse patterns
 * 4. Unusual access patterns
 * 5. Data exfiltration attempts
 */
import { Request, Response, NextFunction } from "express";
import { logAuditEvent } from "../auth";
import { blockIP } from "./security";

// ==================== THREAT LEVELS ====================
export enum ThreatLevel {
  NONE = "none",
  LOW = "low",
  MEDIUM = "medium",
  HIGH = "high",
  CRITICAL = "critical",
}

// ==================== SECURITY EVENTS ====================
interface SecurityEvent {
  timestamp: number;
  ip: string;
  type: string;
  threatLevel: ThreatLevel;
  details: string;
  userId?: string;
  blocked: boolean;
}

// Circular buffer for security events (last 1000 events)
const MAX_EVENTS = 1000;
const securityEvents: SecurityEvent[] = [];

function addSecurityEvent(event: SecurityEvent): void {
  securityEvents.push(event);
  if (securityEvents.length > MAX_EVENTS) {
    securityEvents.shift();
  }
}

export function getSecurityEvents(limit: number = 50): SecurityEvent[] {
  return securityEvents.slice(-limit).reverse();
}

// ==================== RAPID-FIRE DETECTION ====================
// Track request frequency per IP (sliding window)
const requestFrequency: Map<string, number[]> = new Map();

const RAPID_FIRE_WINDOW = 10 * 1000; // 10 seconds
const RAPID_FIRE_THRESHOLD = 50; // 50 requests in 10 seconds = suspicious
const DDOS_THRESHOLD = 100; // 100 requests in 10 seconds = DDoS

function checkRapidFire(ip: string): ThreatLevel {
  const now = Date.now();
  let timestamps = requestFrequency.get(ip);
  
  if (!timestamps) {
    timestamps = [];
    requestFrequency.set(ip, timestamps);
  }
  
  // Add current timestamp
  timestamps.push(now);
  
  // Remove old timestamps outside window
  const cutoff = now - RAPID_FIRE_WINDOW;
  while (timestamps.length > 0 && timestamps[0] < cutoff) {
    timestamps.shift();
  }
  
  const count = timestamps.length;
  
  if (count >= DDOS_THRESHOLD) return ThreatLevel.CRITICAL;
  if (count >= RAPID_FIRE_THRESHOLD) return ThreatLevel.HIGH;
  
  return ThreatLevel.NONE;
}

// ==================== API ABUSE DETECTION ====================
// Track specific endpoint access patterns
const endpointAccess: Map<string, Map<string, number>> = new Map(); // ip -> endpoint -> count

function checkAPIAbuse(ip: string, endpoint: string): ThreatLevel {
  let ipEndpoints = endpointAccess.get(ip);
  if (!ipEndpoints) {
    ipEndpoints = new Map();
    endpointAccess.set(ip, ipEndpoints);
  }
  
  const count = (ipEndpoints.get(endpoint) || 0) + 1;
  ipEndpoints.set(endpoint, count);
  
  // Sensitive endpoints have lower thresholds
  const sensitiveEndpoints = ["/api/trpc/auth.login", "/api/trpc/auth.register", "/api/trpc/users."];
  const isSensitive = sensitiveEndpoints.some(e => endpoint.includes(e));
  
  const threshold = isSensitive ? 20 : 100;
  
  if (count > threshold * 2) return ThreatLevel.HIGH;
  if (count > threshold) return ThreatLevel.MEDIUM;
  
  return ThreatLevel.NONE;
}

// ==================== DATA EXFILTRATION DETECTION ====================
// Track large data responses per IP
const dataTransfer: Map<string, { bytes: number; requests: number; since: number }> = new Map();

const EXFIL_WINDOW = 60 * 1000; // 1 minute
const EXFIL_BYTES_THRESHOLD = 50 * 1024 * 1024; // 50MB in 1 minute
const EXFIL_REQUESTS_THRESHOLD = 200; // 200 data requests in 1 minute

function trackDataTransfer(ip: string, responseSize: number): ThreatLevel {
  const now = Date.now();
  let record = dataTransfer.get(ip);
  
  if (!record || now - record.since > EXFIL_WINDOW) {
    record = { bytes: 0, requests: 0, since: now };
    dataTransfer.set(ip, record);
  }
  
  record.bytes += responseSize;
  record.requests++;
  
  if (record.bytes > EXFIL_BYTES_THRESHOLD || record.requests > EXFIL_REQUESTS_THRESHOLD) {
    return ThreatLevel.HIGH;
  }
  
  return ThreatLevel.NONE;
}

// ==================== MAIN IDS MIDDLEWARE ====================
export function intrusionDetectionMiddleware(req: Request, res: Response, next: NextFunction): void {
  const ip = (req.headers["cf-connecting-ip"] as string) || req.socket.remoteAddress || "unknown";
  const endpoint = req.path;
  
  // 1. Check rapid-fire (DDoS)
  const rapidFireLevel = checkRapidFire(ip);
  if (rapidFireLevel === ThreatLevel.CRITICAL) {
    blockIP(ip, "DDoS pattern detected", 2 * 60 * 60 * 1000); // 2 hour block
    addSecurityEvent({
      timestamp: Date.now(),
      ip,
      type: "ddos_detected",
      threatLevel: ThreatLevel.CRITICAL,
      details: `DDoS pattern: ${DDOS_THRESHOLD}+ requests in ${RAPID_FIRE_WINDOW / 1000}s`,
      blocked: true,
    });
    logAuditEvent({
      action: "ddos_blocked",
      details: { ip, endpoint },
      ipAddress: ip,
    }).catch(() => {});
    res.status(429).json({ error: "تم حظر الوصول بسبب نشاط غير طبيعي" });
    return;
  }
  
  if (rapidFireLevel === ThreatLevel.HIGH) {
    addSecurityEvent({
      timestamp: Date.now(),
      ip,
      type: "rapid_fire",
      threatLevel: ThreatLevel.HIGH,
      details: `High request frequency: ${RAPID_FIRE_THRESHOLD}+ requests in ${RAPID_FIRE_WINDOW / 1000}s`,
      blocked: false,
    });
  }
  
  // 2. Check API abuse
  const abuseLevel = checkAPIAbuse(ip, endpoint);
  if (abuseLevel === ThreatLevel.HIGH) {
    addSecurityEvent({
      timestamp: Date.now(),
      ip,
      type: "api_abuse",
      threatLevel: ThreatLevel.HIGH,
      details: `Excessive access to: ${endpoint}`,
      blocked: false,
    });
  }
  
  // 3. Track response size for exfiltration detection
  let responseSize = 0;
  const origEnd = res.end.bind(res);
  (res as any).end = function(chunk?: any, encoding?: any, cb?: any): Response {
    if (chunk) {
      responseSize += typeof chunk === "string" ? Buffer.byteLength(chunk) : chunk.length || 0;
    }
    
    const exfilLevel = trackDataTransfer(ip, responseSize);
    if (exfilLevel === ThreatLevel.HIGH) {
      addSecurityEvent({
        timestamp: Date.now(),
        ip,
        type: "data_exfiltration",
        threatLevel: ThreatLevel.HIGH,
        details: `Large data transfer detected from IP`,
        blocked: false,
      });
      logAuditEvent({
        action: "possible_exfiltration",
        details: { ip, endpoint, responseSize },
        ipAddress: ip,
      }).catch(() => {});
    }
    
    return origEnd(chunk, encoding, cb);
  };
  
  next();
}

// ==================== IDS STATS ====================
export function getIDSStats() {
  const recentEvents = securityEvents.filter(e => Date.now() - e.timestamp < 60 * 60 * 1000); // Last hour
  
  const threatCounts = {
    critical: recentEvents.filter(e => e.threatLevel === ThreatLevel.CRITICAL).length,
    high: recentEvents.filter(e => e.threatLevel === ThreatLevel.HIGH).length,
    medium: recentEvents.filter(e => e.threatLevel === ThreatLevel.MEDIUM).length,
    low: recentEvents.filter(e => e.threatLevel === ThreatLevel.LOW).length,
  };
  
  const blockedCount = recentEvents.filter(e => e.blocked).length;
  
  return {
    totalEvents: securityEvents.length,
    recentEvents: recentEvents.length,
    threatCounts,
    blockedCount,
    monitoredIPs: requestFrequency.size,
  };
}

// ==================== CLEANUP ====================
// Clean up old tracking data every 5 minutes
setInterval(() => {
  const now = Date.now();
  
  // Clean request frequency
  const freqEntries = Array.from(requestFrequency.entries());
  for (const [ip, timestamps] of freqEntries) {
    const recent = timestamps.filter(t => now - t < RAPID_FIRE_WINDOW);
    if (recent.length === 0) {
      requestFrequency.delete(ip);
    } else {
      requestFrequency.set(ip, recent);
    }
  }
  
  // Clean endpoint access (reset every 5 minutes)
  endpointAccess.clear();
  
  // Clean data transfer tracking
  const dataEntries = Array.from(dataTransfer.entries());
  for (const [ip, record] of dataEntries) {
    if (now - record.since > EXFIL_WINDOW) {
      dataTransfer.delete(ip);
    }
  }
}, 5 * 60 * 1000);
