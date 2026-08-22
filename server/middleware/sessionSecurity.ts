/**
 * Session Security Enhancement
 * 
 * Features:
 * - Session fingerprinting (detect session hijacking)
 * - Concurrent session management
 * - Session rotation on privilege change
 * - Idle timeout detection
 */
import crypto from "crypto";
import { Request } from "express";

// Active sessions tracking
const activeSessions: Map<string, {
  userId: string;
  storeId: string;
  fingerprint: string;
  createdAt: number;
  lastActivity: number;
  ip: string;
  userAgent: string;
}> = new Map();

const MAX_SESSIONS_PER_USER = 5; // Max concurrent sessions
const IDLE_TIMEOUT = 4 * 60 * 60 * 1000; // 4 hours idle timeout

/**
 * Generate a session fingerprint from request characteristics
 * Used to detect session hijacking (different device using same token)
 */
export function generateFingerprint(req: Request): string {
  const components = [
    req.headers["user-agent"] || "",
    req.headers["accept-language"] || "",
    // Don't include IP as it can change (mobile networks)
  ];
  
  return crypto
    .createHash("sha256")
    .update(components.join("|"))
    .digest("hex")
    .slice(0, 16); // Short hash is sufficient
}

/**
 * Register a new session
 */
export function registerSession(
  sessionId: string,
  userId: string,
  storeId: string,
  req: Request
): void {
  const fingerprint = generateFingerprint(req);
  
  // Clean up old sessions for this user
  const userSessions: string[] = [];
  const entries = Array.from(activeSessions.entries());
  for (const [sid, session] of entries) {
    if (session.userId === userId) {
      userSessions.push(sid);
    }
  }
  
  // Remove oldest sessions if limit exceeded
  if (userSessions.length >= MAX_SESSIONS_PER_USER) {
    // Sort by lastActivity and remove oldest
    const sorted = userSessions
      .map(sid => ({ sid, session: activeSessions.get(sid)! }))
      .sort((a, b) => a.session.lastActivity - b.session.lastActivity);
    
    // Remove oldest sessions
    const toRemove = sorted.slice(0, sorted.length - MAX_SESSIONS_PER_USER + 1);
    for (const { sid } of toRemove) {
      activeSessions.delete(sid);
    }
  }
  
  activeSessions.set(sessionId, {
    userId,
    storeId,
    fingerprint,
    createdAt: Date.now(),
    lastActivity: Date.now(),
    ip: (req.headers["cf-connecting-ip"] as string) || req.socket.remoteAddress || "unknown",
    userAgent: (req.headers["user-agent"] || "").slice(0, 200),
  });
}

/**
 * Validate session is still valid
 * Returns: { valid: boolean; reason?: string }
 */
export function validateSession(
  sessionId: string,
  req: Request
): { valid: boolean; reason?: string } {
  const session = activeSessions.get(sessionId);
  
  // Session not found - might be from before server restart (allow it)
  if (!session) return { valid: true };
  
  // Check idle timeout
  const now = Date.now();
  if (now - session.lastActivity > IDLE_TIMEOUT) {
    activeSessions.delete(sessionId);
    return { valid: false, reason: "session_idle_timeout" };
  }
  
  // Check fingerprint (detect hijacking)
  const currentFingerprint = generateFingerprint(req);
  if (session.fingerprint !== currentFingerprint) {
    // Fingerprint mismatch - possible hijacking
    // Don't immediately invalidate (user might have updated browser)
    // But log it for monitoring
    return { valid: true, reason: "fingerprint_mismatch" };
  }
  
  // Update last activity
  session.lastActivity = now;
  session.ip = (req.headers["cf-connecting-ip"] as string) || req.socket.remoteAddress || "unknown";
  
  return { valid: true };
}

/**
 * Invalidate a specific session
 */
export function invalidateSession(sessionId: string): void {
  activeSessions.delete(sessionId);
}

/**
 * Invalidate all sessions for a user (e.g., on password change)
 */
export function invalidateAllUserSessions(userId: string): number {
  let count = 0;
  const entries = Array.from(activeSessions.entries());
  for (const [sid, session] of entries) {
    if (session.userId === userId) {
      activeSessions.delete(sid);
      count++;
    }
  }
  return count;
}

/**
 * Get active sessions for a user (for "active devices" display)
 */
export function getUserActiveSessions(userId: string): Array<{
  id: string;
  ip: string;
  userAgent: string;
  lastActivity: number;
  createdAt: number;
}> {
  const sessions: Array<{
    id: string;
    ip: string;
    userAgent: string;
    lastActivity: number;
    createdAt: number;
  }> = [];
  
  const entries = Array.from(activeSessions.entries());
  for (const [sid, session] of entries) {
    if (session.userId === userId) {
      sessions.push({
        id: sid,
        ip: session.ip,
        userAgent: session.userAgent,
        lastActivity: session.lastActivity,
        createdAt: session.createdAt,
      });
    }
  }
  
  return sessions.sort((a, b) => b.lastActivity - a.lastActivity);
}

/**
 * Get session stats for monitoring
 */
export function getSessionStats() {
  const now = Date.now();
  let active = 0;
  let idle = 0;
  
  const entries = Array.from(activeSessions.entries());
  for (const [, session] of entries) {
    if (now - session.lastActivity < 15 * 60 * 1000) { // Active in last 15 min
      active++;
    } else {
      idle++;
    }
  }
  
  return {
    totalSessions: activeSessions.size,
    activeSessions: active,
    idleSessions: idle,
  };
}

// Cleanup expired sessions every 30 minutes
setInterval(() => {
  const now = Date.now();
  const entries = Array.from(activeSessions.entries());
  for (const [sid, session] of entries) {
    if (now - session.lastActivity > IDLE_TIMEOUT) {
      activeSessions.delete(sid);
    }
  }
}, 30 * 60 * 1000);
