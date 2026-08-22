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
 * SCALING:
 * - instances: "max" uses all CPU cores
 * - instances: 4 for 4 workers (recommended for 500 stores)
 * - pm2 scale x-states +2 (add 2 more workers at runtime)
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
      
      // Graceful shutdown
      kill_timeout: 5000,
      wait_ready: true,
      listen_timeout: 10000,
      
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
    
    // Background job worker (BullMQ)
    {
      name: "x-states-worker",
      script: "./dist/worker.js",
      instances: 2, // 2 workers for background jobs
      exec_mode: "cluster",
      
      node_args: "--max-old-space-size=256",
      max_memory_restart: "300M",
      
      autorestart: true,
      max_restarts: 5,
      restart_delay: 2000,
      
      log_date_format: "YYYY-MM-DD HH:mm:ss Z",
      error_file: "./logs/worker-error.log",
      out_file: "./logs/worker-out.log",
      merge_logs: true,
      
      env: {
        NODE_ENV: "production",
      },
    },
  ],
};
