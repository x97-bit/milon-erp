/**
 * X-States ERP: PM2 Ecosystem Configuration
 *
 * DEPLOYMENT INSTRUCTIONS:
 * 1. Install PM2 globally: npm install -g pm2
 * 2. Build the project: pnpm build
 * 3. Start: pm2 start server/infrastructure/ecosystem.config.cjs
 * 4. Monitor: pm2 monit
 * 5. Logs: pm2 logs x-states
 *
 * This configuration starts only the production artifact emitted by `pnpm build`:
 * `dist/index.js`. Scheduled work is invoked through authenticated HTTP endpoints;
 * this repository does not emit a separate worker artifact or send PM2 IPC ready
 * messages.
 */

module.exports = {
  apps: [
    {
      name: "x-states",
      script: "./dist/index.js",
      instances: "max", // Use all available CPU cores
      exec_mode: "cluster", // Enable cluster mode

      // Performance
      node_args: "--max-old-space-size=512", // 512MB per worker
      max_memory_restart: "600M", // Restart if exceeds 600MB

      // Graceful shutdown. Do not enable `wait_ready`: server/index.ts does not
      // call process.send("ready"), so PM2 would otherwise wait for a signal that
      // is never emitted.
      kill_timeout: 5000,

      // Auto-restart
      autorestart: true,
      max_restarts: 10,
      restart_delay: 1000,

      // Logging
      log_date_format: "YYYY-MM-DD HH:mm:ss Z",
      error_file: "./logs/error.log",
      out_file: "./logs/out.log",
      merge_logs: true,

      // Environment
      env: {
        NODE_ENV: "production",
        PORT: 3001,
      },

      // Health monitoring
      exp_backoff_restart_delay: 100,
    },
  ],
};
