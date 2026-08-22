/**
 * System Monitoring Dashboard - Super Admin
 * Shows real-time system performance metrics: cache, requests, memory, endpoints
 */

import { useState, useEffect, useCallback } from "react";
import { motion } from "framer-motion";
import {
  Activity,
  Database,
  Cpu,
  HardDrive,
  Zap,
  RefreshCw,
  Server,
  Clock,
  TrendingUp,
  AlertTriangle,
  CheckCircle,
  BarChart3,
} from "lucide-react";
import { Button } from "@/components/ui/button";

interface SystemMetrics {
  cache: {
    size: number;
    maxSize: number;
    hits: number;
    misses: number;
    sets: number;
    invalidations: number;
    evictions: number;
    hitRate: number;
    totalRequests: number;
    uptimeMs: number;
    uptimeHours: number;
  };
  system: {
    totalRequests: number;
    totalErrors: number;
    errorRate: number;
    avgRequestsPerMinute: number;
    currentMinuteRequests: number;
    uptimeMs: number;
    uptimeHours: number;
    startTime: number;
  };
  endpoints: Record<string, {
    requestCount: number;
    avgDuration: number;
    maxDuration: number;
    minDuration: number;
  }>;
  memory: {
    rss: number;
    heapTotal: number;
    heapUsed: number;
    external: number;
    arrayBuffers: number;
  };
  uptime: number;
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
  if (ms < 3600000) return `${Math.floor(ms / 60000)}m`;
  return `${(ms / 3600000).toFixed(1)}h`;
}

function MetricCard({ title, value, subtitle, icon: Icon, color, trend }: {
  title: string;
  value: string | number;
  subtitle?: string;
  icon: any;
  color: string;
  trend?: "up" | "down" | "neutral";
}) {
  return (
    <div className="bg-white dark:bg-gray-800 rounded-xl p-5 border border-gray-200 dark:border-gray-700 shadow-sm hover:shadow-md transition-shadow">
      <div className="flex items-start justify-between">
        <div className="flex-1">
          <p className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">{title}</p>
          <p className="text-2xl font-bold mt-1 text-gray-900 dark:text-white">{value}</p>
          {subtitle && (
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{subtitle}</p>
          )}
        </div>
        <div className={`w-10 h-10 rounded-lg flex items-center justify-center ${color}`}>
          <Icon className="w-5 h-5 text-white" />
        </div>
      </div>
    </div>
  );
}

function ProgressBar({ value, max, label, color }: { value: number; max: number; label: string; color: string }) {
  const percentage = max > 0 ? Math.min((value / max) * 100, 100) : 0;
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-xs">
        <span className="text-gray-600 dark:text-gray-400">{label}</span>
        <span className="font-medium text-gray-900 dark:text-white">{percentage.toFixed(1)}%</span>
      </div>
      <div className="h-2 bg-gray-200 dark:bg-gray-700 rounded-full overflow-hidden">
        <div
          className={`h-full rounded-full ${color} transition-all duration-150`}
          style={{ width: `${percentage}%` }}
        />
      </div>
    </div>
  );
}

export default function SuperAdminMonitoring() {
  const [metrics, setMetrics] = useState<SystemMetrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);

  const fetchMetrics = useCallback(async () => {
    try {
      const res = await fetch("/api/system/metrics", { credentials: "include" });
      if (!res.ok) throw new Error("Failed to fetch metrics");
      const data = await res.json();
      setMetrics(data);
      setError(null);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchMetrics();
  }, [fetchMetrics]);

  useEffect(() => {
    if (!autoRefresh) return;
    const interval = setInterval(fetchMetrics, 5000); // Refresh every 5 seconds
    return () => clearInterval(interval);
  }, [autoRefresh, fetchMetrics]);

  const getHealthStatus = () => {
    if (!metrics) return { status: "unknown", color: "text-gray-500", bg: "bg-gray-100" };
    if (metrics.system.errorRate > 5) return { status: "حرج", color: "text-red-600", bg: "bg-red-50 dark:bg-red-900/20" };
    if (metrics.system.errorRate > 1) return { status: "تحذير", color: "text-yellow-600", bg: "bg-yellow-50 dark:bg-yellow-900/20" };
    return { status: "سليم", color: "text-green-600", bg: "bg-green-50 dark:bg-green-900/20" };
  };

  const health = getHealthStatus();

  // Sort endpoints by request count
  const sortedEndpoints = metrics?.endpoints
    ? Object.entries(metrics.endpoints)
        .sort(([, a], [, b]) => b.requestCount - a.requestCount)
        .slice(0, 15)
    : [];

  return (
    <>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-gray-900 dark:text-white">مراقبة النظام</h1>
            <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
              أداء النظام في الوقت الفعلي
            </p>
          </div>
          <div className="flex items-center gap-3">
            {/* Health Status Badge */}
            <div className={`flex items-center gap-2 px-3 py-1.5 rounded-full ${health.bg}`}>
              {health.status === "سليم" ? (
                <CheckCircle className={`w-4 h-4 ${health.color}`} />
              ) : (
                <AlertTriangle className={`w-4 h-4 ${health.color}`} />
              )}
              <span className={`text-sm font-medium ${health.color}`}>{health.status}</span>
            </div>
            
            <Button
              variant="outline"
              size="sm"
              onClick={() => setAutoRefresh(!autoRefresh)}
              className={autoRefresh ? "border-green-300 text-green-700" : ""}
            >
              <RefreshCw className={`w-4 h-4 mr-1 ${autoRefresh ? "animate-spin" : ""}`} />
              {autoRefresh ? "تحديث تلقائي" : "متوقف"}
            </Button>
            <Button variant="outline" size="sm" onClick={fetchMetrics}>
              <RefreshCw className="w-4 h-4" />
            </Button>
          </div>
        </div>

        {error && (
          <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg p-4">
            <p className="text-red-700 dark:text-red-400 text-sm">{error}</p>
          </div>
        )}

        {loading && !metrics ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 py-4">
            {[...Array(8)].map((_, i) => (
              <div key={i} className="h-24 bg-muted/50 rounded-xl animate-pulse" />
            ))}
          </div>
        ) : metrics ? (
          <>
            {/* System KPIs */}
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
              <MetricCard
                title="إجمالي الطلبات"
                value={metrics.system.totalRequests.toLocaleString()}
                subtitle={`${metrics.system.avgRequestsPerMinute}/دقيقة`}
                icon={Activity}
                color="bg-primary"
              />
              <MetricCard
                title="الأخطاء"
                value={metrics.system.totalErrors.toLocaleString()}
                subtitle={`${metrics.system.errorRate}% معدل الخطأ`}
                icon={AlertTriangle}
                color={metrics.system.errorRate > 1 ? "bg-red-500" : "bg-green-500"}
              />
              <MetricCard
                title="وقت التشغيل"
                value={`${metrics.system.uptimeHours}h`}
                subtitle={formatDuration(metrics.uptime * 1000)}
                icon={Clock}
                color="bg-primary"
              />
              <MetricCard
                title="Cache Hit Rate"
                value={`${metrics.cache.hitRate}%`}
                subtitle={`${metrics.cache.hits} hits / ${metrics.cache.misses} misses`}
                icon={Zap}
                color={metrics.cache.hitRate > 50 ? "bg-green-500" : "bg-yellow-500"}
              />
              <MetricCard
                title="حجم الـ Cache"
                value={`${metrics.cache.size}`}
                subtitle={`من ${metrics.cache.maxSize} حد أقصى`}
                icon={Database}
                color="bg-primary/50"
              />
              <MetricCard
                title="الذاكرة"
                value={formatBytes(metrics.memory.heapUsed)}
                subtitle={`من ${formatBytes(metrics.memory.heapTotal)}`}
                icon={HardDrive}
                color="bg-amber-500"
              />
            </div>

            {/* Resource Usage */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Memory Usage */}
              <div className="bg-white dark:bg-gray-800 rounded-xl p-6 border border-gray-200 dark:border-gray-700">
                <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-4 flex items-center gap-2">
                  <Cpu className="w-5 h-5 text-primary" />
                  استخدام الذاكرة
                </h3>
                <div className="space-y-4">
                  <ProgressBar
                    value={metrics.memory.heapUsed}
                    max={metrics.memory.heapTotal}
                    label="Heap Used"
                    color="bg-primary/50"
                  />
                  <ProgressBar
                    value={metrics.memory.rss}
                    max={metrics.memory.rss * 1.5}
                    label="RSS Memory"
                    color="bg-primary"
                  />
                  <ProgressBar
                    value={metrics.cache.size}
                    max={metrics.cache.maxSize}
                    label="Cache Entries"
                    color="bg-green-500"
                  />
                  <div className="grid grid-cols-2 gap-3 mt-4 pt-4 border-t border-gray-100 dark:border-gray-700">
                    <div className="text-center">
                      <p className="text-xs text-gray-500">External</p>
                      <p className="text-sm font-bold text-gray-900 dark:text-white">{formatBytes(metrics.memory.external)}</p>
                    </div>
                    <div className="text-center">
                      <p className="text-xs text-gray-500">Array Buffers</p>
                      <p className="text-sm font-bold text-gray-900 dark:text-white">{formatBytes(metrics.memory.arrayBuffers)}</p>
                    </div>
                  </div>
                </div>
              </div>

              {/* Cache Performance */}
              <div className="bg-white dark:bg-gray-800 rounded-xl p-6 border border-gray-200 dark:border-gray-700">
                <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-4 flex items-center gap-2">
                  <Zap className="w-5 h-5 text-yellow-500" />
                  أداء الـ Cache
                </h3>
                <div className="space-y-4">
                  <ProgressBar
                    value={metrics.cache.hits}
                    max={metrics.cache.hits + metrics.cache.misses}
                    label="Hit Rate"
                    color="bg-green-500"
                  />
                  <div className="grid grid-cols-2 gap-3">
                    <div className="bg-green-50 dark:bg-green-900/20 rounded-lg p-3 text-center">
                      <p className="text-xs text-green-600 dark:text-green-400">Hits</p>
                      <p className="text-lg font-bold text-green-700 dark:text-green-300">{metrics.cache.hits.toLocaleString()}</p>
                    </div>
                    <div className="bg-red-50 dark:bg-red-900/20 rounded-lg p-3 text-center">
                      <p className="text-xs text-red-600 dark:text-red-400">Misses</p>
                      <p className="text-lg font-bold text-red-700 dark:text-red-300">{metrics.cache.misses.toLocaleString()}</p>
                    </div>
                    <div className="bg-primary/5 dark:bg-emerald-900/20 rounded-lg p-3 text-center">
                      <p className="text-xs text-primary dark:text-primary">Sets</p>
                      <p className="text-lg font-bold text-primary dark:text-emerald-300">{metrics.cache.sets.toLocaleString()}</p>
                    </div>
                    <div className="bg-amber-50 dark:bg-amber-900/20 rounded-lg p-3 text-center">
                      <p className="text-xs text-amber-600 dark:text-amber-400">Evictions</p>
                      <p className="text-lg font-bold text-amber-700 dark:text-amber-300">{metrics.cache.evictions.toLocaleString()}</p>
                    </div>
                  </div>
                  <div className="pt-3 border-t border-gray-100 dark:border-gray-700">
                    <div className="flex justify-between text-xs text-gray-500">
                      <span>Invalidations: {metrics.cache.invalidations.toLocaleString()}</span>
                      <span>Uptime: {metrics.cache.uptimeHours}h</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Endpoint Performance Table */}
            <div className="bg-white dark:bg-gray-800 rounded-xl p-6 border border-gray-200 dark:border-gray-700">
              <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-4 flex items-center gap-2">
                <BarChart3 className="w-5 h-5 text-primary" />
                أداء الـ Endpoints (أعلى 15)
              </h3>
              {sortedEndpoints.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-gray-200 dark:border-gray-700">
                        <th className="text-right py-2 px-3 text-gray-500 font-medium">Endpoint</th>
                        <th className="text-center py-2 px-3 text-gray-500 font-medium">الطلبات</th>
                        <th className="text-center py-2 px-3 text-gray-500 font-medium">متوسط</th>
                        <th className="text-center py-2 px-3 text-gray-500 font-medium">أقصى</th>
                        <th className="text-center py-2 px-3 text-gray-500 font-medium">الحالة</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sortedEndpoints.map(([endpoint, data]) => (
                        <tr key={endpoint} className="border-b border-gray-100 dark:border-gray-700/50 hover:bg-gray-50 dark:hover:bg-gray-700/30">
                          <td className="py-2 px-3 font-mono text-xs text-gray-700 dark:text-gray-300 max-w-[200px] truncate">
                            {endpoint}
                          </td>
                          <td className="py-2 px-3 text-center font-medium text-gray-900 dark:text-white">
                            {data.requestCount}
                          </td>
                          <td className="py-2 px-3 text-center">
                            <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${
                              data.avgDuration > 500 ? "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400" :
                              data.avgDuration > 200 ? "bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-400" :
                              "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400"
                            }`}>
                              {data.avgDuration}ms
                            </span>
                          </td>
                          <td className="py-2 px-3 text-center text-xs text-gray-600 dark:text-gray-400">
                            {data.maxDuration}ms
                          </td>
                          <td className="py-2 px-3 text-center">
                            {data.avgDuration > 500 ? (
                              <AlertTriangle className="w-4 h-4 text-red-500 mx-auto" />
                            ) : data.avgDuration > 200 ? (
                              <TrendingUp className="w-4 h-4 text-yellow-500 mx-auto" />
                            ) : (
                              <CheckCircle className="w-4 h-4 text-green-500 mx-auto" />
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="text-center py-8 text-gray-500">
                  <Server className="w-12 h-12 mx-auto mb-3 opacity-30" />
                  <p>لا توجد بيانات بعد - انتظر بعض الطلبات</p>
                </div>
              )}
            </div>

            {/* System Info */}
            <div className="bg-white dark:bg-gray-800 rounded-xl p-6 border border-gray-200 dark:border-gray-700">
              <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-4 flex items-center gap-2">
                <Server className="w-5 h-5 text-gray-500" />
                معلومات النظام
              </h3>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div className="text-center p-3 bg-gray-50 dark:bg-gray-700/50 rounded-lg">
                  <p className="text-xs text-gray-500">Process Uptime</p>
                  <p className="text-sm font-bold text-gray-900 dark:text-white">{formatDuration(metrics.uptime * 1000)}</p>
                </div>
                <div className="text-center p-3 bg-gray-50 dark:bg-gray-700/50 rounded-lg">
                  <p className="text-xs text-gray-500">طلبات/دقيقة</p>
                  <p className="text-sm font-bold text-gray-900 dark:text-white">{metrics.system.currentMinuteRequests}</p>
                </div>
                <div className="text-center p-3 bg-gray-50 dark:bg-gray-700/50 rounded-lg">
                  <p className="text-xs text-gray-500">Connection Pool</p>
                  <p className="text-sm font-bold text-gray-900 dark:text-white">150 max</p>
                </div>
                <div className="text-center p-3 bg-gray-50 dark:bg-gray-700/50 rounded-lg">
                  <p className="text-xs text-gray-500">Cache TTL</p>
                  <p className="text-sm font-bold text-gray-900 dark:text-white">10s-60s</p>
                </div>
              </div>
            </div>
          </>
        ) : null}
      </div>
    </>
  );
}
