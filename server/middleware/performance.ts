import { Request, Response, NextFunction } from "express";

// Track request metrics
interface RequestMetrics {
  startTime: number;
  endTime?: number;
  duration?: number;
  statusCode?: number;
}

const metrics: Map<string, RequestMetrics[]> = new Map();

/**
 * Middleware to track request performance
 */
export function performanceMiddleware(req: Request, res: Response, next: NextFunction): void {
  const startTime = Date.now();
  const endpoint = req.path;

  // Track response completion
  res.on('finish', () => {
    const duration = Date.now() - startTime;
    
    if (!metrics.has(endpoint)) {
      metrics.set(endpoint, []);
    }
    
    const endpointMetrics = metrics.get(endpoint)!;
    endpointMetrics.push({
      startTime,
      endTime: Date.now(),
      duration,
      statusCode: res.statusCode,
    });

    // Keep only last 100 requests per endpoint
    if (endpointMetrics.length > 100) {
      endpointMetrics.shift();
    }

    // Log slow requests (> 1 second)
    if (duration > 1000) {
      console.warn(`[SLOW REQUEST] ${req.method} ${endpoint} took ${duration}ms`);
    }
  });

  next();
}

/**
 * Get performance metrics for monitoring
 */
export function getMetrics(): Record<string, any> {
  const summary: Record<string, any> = {};
  
  metrics.forEach((requests, endpoint) => {
    if (requests.length === 0) return;
    
    const durations = requests.map((r: RequestMetrics) => r.duration || 0);
    const avgDuration = durations.reduce((a: number, b: number) => a + b, 0) / durations.length;
    const maxDuration = Math.max(...durations);
    const minDuration = Math.min(...durations);
    
    summary[endpoint] = {
      requestCount: requests.length,
      avgDuration: Math.round(avgDuration),
      maxDuration,
      minDuration,
      lastRequest: requests[requests.length - 1],
    };
  });
  
  return summary;
}

/**
 * Rate limiting middleware to prevent abuse
 */
export function rateLimitMiddleware(maxRequests: number = 1000, windowMs: number = 60000) {
  const requestCounts: Map<string, number[]> = new Map();

  return (req: Request, res: Response, next: NextFunction): void => {
    const clientIp = (req.headers['cf-connecting-ip'] as string) || req.socket.remoteAddress || 'unknown';
    const now = Date.now();

    if (!requestCounts.has(clientIp)) {
      requestCounts.set(clientIp, []);
    }

    const timestamps = requestCounts.get(clientIp)!;
    
    // Remove old timestamps outside the window
    const validTimestamps = timestamps.filter((t: number) => now - t < windowMs);
    
    if (validTimestamps.length >= maxRequests) {
      res.status(429).json({
        error: 'Too many requests',
        retryAfter: Math.ceil((validTimestamps[0] + windowMs - now) / 1000),
      });
      return;
    }

    validTimestamps.push(now);
    requestCounts.set(clientIp, validTimestamps);

    next();
  };
}

/**
 * Request timeout middleware
 */
export function requestTimeoutMiddleware(timeoutMs: number = 30000) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const timeout = setTimeout(() => {
      if (!res.headersSent) {
        res.status(408).json({ error: 'Request timeout' });
      }
    }, timeoutMs);

    res.on('finish', () => clearTimeout(timeout));
    res.on('close', () => clearTimeout(timeout));

    next();
  };
}
