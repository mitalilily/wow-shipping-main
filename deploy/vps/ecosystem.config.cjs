const path = require("node:path");
const base = process.env.WOW_DEPLOY_ROOT || "/opt/wowshipping";
module.exports = {
  apps: [{
    name: "wowshipping-api",
    cwd: path.join(base, "current", "server"),
    script: "dist/index.js",
    interpreter: process.env.WOW_NODE || process.execPath,
    instances: 1,
    exec_mode: "fork",
    autorestart: true,
    max_memory_restart: "900M",
    restart_delay: 3000,
    min_uptime: "30s",
    max_restarts: 10,
    kill_timeout: 15000,
    time: true,
    merge_logs: true,
    out_file: path.join(base, "shared", "logs", "api-out.log"),
    error_file: path.join(base, "shared", "logs", "api-error.log"),
    env: {
      NODE_ENV: "production",
      DOTENV_CONFIG_PATH: path.join(base, "shared", "server.env"),
      NODE_OPTIONS: "--max-old-space-size=768",
    },
  }],
};
