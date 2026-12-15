#!/usr/bin/env bash
set -euo pipefail
test "$(id -u)" = 0
base=/opt/wowshipping
test "$(readlink -m "$base")" = /opt/wowshipping
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y ca-certificates curl xz-utils nginx certbot python3-certbot-nginx postgresql-client
id wowshipping-app >/dev/null 2>&1 || useradd --system --home-dir "$base/shared" --shell /usr/sbin/nologin wowshipping-app
install -d -m 0755 "$base" "$base/releases" "$base/incoming" /var/www/letsencrypt
install -d -m 0750 -o wowshipping-app -g wowshipping-app "$base/shared" "$base/shared/logs" "$base/shared/.pm2"
# The runtime lives outside releases and is isolated from the existing landing site.
if ! test -x "$base/runtime/bin/npm"; then
    version=${WOW_NODE_VERSION:-24.23.0}
    [[ "$version" =~ ^24\.[0-9]+\.[0-9]+$ ]]
    case "$(uname -m)" in x86_64) arch=x64 ;; aarch64) arch=arm64 ;; *) exit 1 ;; esac
    file="node-v$version-linux-$arch.tar.xz"
    install -d "$base/runtime"
    curl -fsS "https://nodejs.org/dist/v$version/$file" -o "$base/incoming/$file"
    curl -fsS "https://nodejs.org/dist/v$version/SHASUMS256.txt" -o "$base/incoming/SHASUMS256.txt"
    (cd "$base/incoming"; awk -v name="$file" '$2==name' SHASUMS256.txt | sha256sum --check --strict -)
    tar -xJf "$base/incoming/$file" --strip-components=1 -C "$base/runtime"
fi
export PATH="$base/runtime/bin:$PATH"
if ! test -x "$base/runtime/bin/pm2"; then npm install --global --prefix "$base/runtime" pm2@6; fi
node --version
npm --version
printf 'WOW web runtime prepared; PM2 runs as wowshipping-app.\n'
