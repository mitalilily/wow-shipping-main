#!/usr/bin/env bash
set -euo pipefail
test "$(id -u)" = 0
: "${WOW_DATABASE_PASSWORD:?Supply the generated password privately through the process environment}"
export DEBIAN_FRONTEND=noninteractive
if ! command -v pg_createcluster >/dev/null || ! test -x /usr/lib/postgresql/16/bin/postgres; then
    apt-get update -qq
    apt-get install -y curl ca-certificates gnupg postgresql-common
    install -d /usr/share/postgresql-common/pgdg
    curl -fsS https://www.postgresql.org/media/keys/ACCC4CF8.asc -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc
    fingerprint=$(gpg --show-keys --with-colons /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc | awk -F: '$1=="fpr" {print $10; exit}')
    test "$fingerprint" = B97B0AFCAA1A47F044F244A07FCC7D46ACCC4CF8
    . /etc/os-release
    printf 'deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt %s-pgdg main\n' "$VERSION_CODENAME" > /etc/apt/sources.list.d/wowshipping-pgdg.list
    apt-get update -qq
    apt-get install -y postgresql-16 postgresql-client-16
fi
if ! test -d /etc/postgresql/16/wowshipping; then
    pg_createcluster 16 wowshipping --port 5433 --start
fi
pg_conftool 16 wowshipping set listen_addresses localhost
pg_conftool 16 wowshipping set password_encryption scram-sha-256
pg_ctlcluster 16 wowshipping restart
export WOW_DATABASE_PASSWORD
runuser --preserve-environment -u postgres -- /usr/lib/postgresql/16/bin/psql -X -p 5433 -v ON_ERROR_STOP=1 <<'SQL'
\getenv db_password WOW_DATABASE_PASSWORD
SET password_encryption = 'scram-sha-256';
SELECT format('CREATE ROLE wowshipping LOGIN PASSWORD %L', :'db_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='wowshipping') \gexec
SELECT 'CREATE DATABASE wowshipping OWNER wowshipping'
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname='wowshipping') \gexec
SELECT 1/count(*) FROM pg_database WHERE datname='wowshipping' AND pg_get_userbyid(datdba)='wowshipping';
REVOKE ALL ON DATABASE wowshipping FROM PUBLIC;
SQL
systemctl enable postgresql@16-wowshipping.service
printf 'WOW PostgreSQL ready on loopback port 5433. No existing database was dropped.\n'
