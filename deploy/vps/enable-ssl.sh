#!/usr/bin/env bash
set -euo pipefail
test "$(id -u)" = 0
email=${1:?Supply the certificate account email}
certbot --nginx --non-interactive --agree-tos --email "$email" --redirect --cert-name wowshipping-panels \
    -d app.wowshippings.com -d admin.wowshippings.com -d api.wowshippings.com
systemctl enable --now certbot.timer
nginx -t
systemctl reload nginx
certbot renew --dry-run --cert-name wowshipping-panels
