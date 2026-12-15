#!/usr/bin/env bash
set -euo pipefail
test "$(id -u)" = 0
base=/opt/wowshipping
archive=${1:?Supply the source release archive}
case "$archive" in /opt/wowshipping/incoming/*.tgz) ;; *) echo 'Unexpected archive location' >&2; exit 1 ;; esac
test -f "$archive"
test -f "$base/shared/server.env"
test "$(stat -c %a "$base/shared/server.env")" = 600
export PATH="$base/runtime/bin:$PATH"
release="$base/releases/$(date -u +%Y%m%dT%H%M%SZ)"
install -d -m 0755 "$release"
tar -tzf "$archive" | awk '/^\// || /(^|\/)\.\.(\/|$)/ {bad=1} END {exit bad}'
tar -xzf "$archive" --no-same-owner -C "$release"
test -f "$release/server/package.json"
chown -R wowshipping-app:wowshipping-app "$release"
app() { runuser -u wowshipping-app -- env PATH="$PATH" HOME="$base/shared" PM2_HOME="$base/shared/.pm2" "$@"; }
cd "$release"
app npm ci --include=dev --no-audit --no-fund
app npm run build --workspace=server
app env VITE_API_URL=https://api.wowshippings.com/api NODE_OPTIONS=--max-old-space-size=2048 npm run build --workspace=client
app env VITE_API_URL=https://api.wowshippings.com/api NODE_OPTIONS=--max-old-space-size=2048 npm run build --workspace=admin
test -f client/dist/index.html
test -f admin/dist/index.html
# Bootstrap only creates absent tables; startup runs reviewed migrations and idempotent seeds.
app env DOTENV_CONFIG_PATH="$base/shared/server.env" node server/dist/scripts/bootstrapDatabase.js
previous=$(readlink -f "$base/current" || true)
ln -sfn "$release" "$base/next"
mv -Tf "$base/next" "$base/current"
app pm2 startOrRestart "$base/current/deploy/vps/ecosystem.config.cjs" --update-env
healthy=false
for attempt in $(seq 1 60); do
    if curl -fsS http://127.0.0.1:3210/api/health >/dev/null 2>&1; then healthy=true; break; fi
    sleep 2
done
if ! $healthy; then
    case "$previous" in "$base/releases/"*) ln -sfn "$previous" "$base/current"; app pm2 startOrRestart "$base/current/deploy/vps/ecosystem.config.cjs" --update-env ;; esac
    echo 'Release failed its health check. Inspect PM2 logs before proceeding.' >&2
    exit 1
fi
app pm2 save
install -m 0644 deploy/vps/wowshipping-pm2.service /etc/systemd/system/wowshipping-pm2.service
systemctl daemon-reload
systemctl enable wowshipping-pm2.service
if ! systemctl is-active --quiet wowshipping-pm2.service; then
    app pm2 kill
    systemctl start wowshipping-pm2.service
    for attempt in $(seq 1 60); do
        if curl -fsS http://127.0.0.1:3210/api/health >/dev/null 2>&1; then break; fi
        sleep 2
    done
fi
if ! test -f /etc/nginx/sites-available/wowshipping-panels; then
    install -m 0644 deploy/vps/nginx-http.conf /etc/nginx/sites-available/wowshipping-panels
fi
ln -sfn /etc/nginx/sites-available/wowshipping-panels /etc/nginx/sites-enabled/wowshipping-panels
nginx -t
systemctl reload nginx
curl -fsS http://127.0.0.1:3210/api/health
printf '\nActive WOW release: %s\n' "$release"
