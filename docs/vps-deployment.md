# WOW Shipping VPS deployment

The primary deployment uses the existing Ubuntu VPS at `200.97.176.249`:

| Host | Purpose |
| --- | --- |
| `https://wowshippings.com` | Existing landing website |
| `https://app.wowshippings.com/signup?method=password` | Seller authentication and panel |
| `https://admin.wowshippings.com` | Admin authentication and panel |
| `https://api.wowshippings.com` | REST API, assets, integrations and Socket.IO |

Hostinger DNS uses A records `app`, `admin` and `api`, all pointing at the VPS with a 300-second TTL. The existing apex, www and Google Workspace mail records are retained.

## Runtime and database

`/opt/wowshipping/runtime` contains the verified official Node 24 runtime and PM2 6. The backend runs as the unprivileged `wowshipping-app` user. Nginx serves the two Vite builds and proxies API/Socket.IO requests to `127.0.0.1:3210`; the backend is not bound to the public interface. One PM2 fork is intentional because this API owns scheduled jobs. Multiple workers would duplicate those jobs.

The dedicated PostgreSQL 16 cluster is named `wowshipping`, with database and login role `wowshipping`, on loopback port **5433**. It is a new installation, not an import of the Render database. Previous Render accounts, orders, balances and encrypted provider records are not copied. The setup script never drops or truncates an existing database. PostgreSQL listens only on localhost and uses SCRAM password authentication for TCP connections. A database on another machine requires verified TLS or a private encrypted tunnel; the common bootstrap/runtime transport supports `DATABASE_SSL=true` and an optional `DATABASE_SSL_CA_FILE`.

Environment values are stored in `/opt/wowshipping/shared/server.env` with mode 0600, outside release archives and Git. Database passwords, JWT signing keys, document-encryption keys and the initial admin password are generated separately for this fresh deployment. Keep the encryption key stable and backed up. Never copy this file into the repository or a web root.

Core schema initialization is handled by `server/dist/scripts/bootstrapDatabase.js`. API startup applies the reviewed additive migrations, creates the international/operational tables and seeds the bootstrap admin, role presets, plans, provider/courier templates, zones and the packaged 26,986 PIN-code records. Reference seeding only inserts missing records and preserves configured credentials and prices. Do not run the legacy destructive seed commands against a live database.

## First deployment

The scripts assume this domain and the isolated paths above. Review them before adapting them to a different installation. Transfer source archives and environment files through authenticated SSH/SFTP; do not embed secrets in shell history or command arguments.

1. Run `bash deploy/vps/prepare-web.sh` as root. The downloaded Node archive is checked against its official SHA256 manifest.
2. Export `WOW_DATABASE_PASSWORD` privately and run `bash deploy/vps/prepare-postgres.sh`. This creates only the dedicated cluster, login role and database if absent. It leaves other clusters intact.
3. Install the completed environment file at `/opt/wowshipping/shared/server.env`, owned by `wowshipping-app`, mode 0600. The example is `deploy/vps/server.env.example` and contains no working secrets.
4. Upload the source archive under `/opt/wowshipping/incoming/`, verify its SHA256 and run `bash deploy/vps/deploy-release.sh /opt/wowshipping/incoming/<release>.tgz`.
5. Verify DNS from public resolvers. Run `bash deploy/vps/enable-ssl.sh <certificate-account-email>` to issue the panel/API certificate, enable HTTP-to-HTTPS redirects and test renewal.

The release script installs locked dependencies and builds on Linux. It overrides the frontends’ API URL with `https://api.wowshippings.com/api`, bootstraps the schema, switches the `current` symlink, starts PM2 and waits for a healthy API. Previous releases remain available. The supplied shell files use LF line endings in Git archives.

The existing landing website has its own release process in `mitalilily/wow-shipping`; its primary desktop/mobile/reduced-motion CTAs and booking aliases lead to seller authentication. It continues using its existing Nginx virtual host and certificate. Its tracking service on port 3100 remains separate from the platform API.

## Operations

```sh
systemctl status wowshipping-pm2 postgresql@16-wowshipping nginx certbot.timer
runuser -u wowshipping-app -- env PM2_HOME=/opt/wowshipping/shared/.pm2 PATH=/opt/wowshipping/runtime/bin:/usr/bin:/bin pm2 status
runuser -u wowshipping-app -- env PM2_HOME=/opt/wowshipping/shared/.pm2 PATH=/opt/wowshipping/runtime/bin:/usr/bin:/bin pm2 logs wowshipping-api --lines 80
curl --fail https://api.wowshippings.com/api/health
nginx -t
certbot renew --dry-run --cert-name wowshipping-panels
```

The PM2 process list is saved, and `wowshipping-pm2.service` resurrects it after a server restart. PM2 Plus/cloud monitoring is intentionally not connected. API logs are in `/opt/wowshipping/shared/logs/`.

For an application rollback, first inspect the error and select an existing release under `/opt/wowshipping/releases/`. Change the `current` symlink to that verified path and restart `wowshipping-api` using the same PM2 home/user. Do not automatically reverse database migrations. Later app releases preserve the installed Certbot-managed Nginx file; they do not overwrite its SSL configuration.

## Authentication and integrations

The initial superadmin uses the generated credentials delivered privately to the owner. Verify password login and refresh-cookie rotation over HTTPS. The seller authentication route preserves the existing onboarding and access checks; landing-page links do not grant access or bypass sign-in.

Email OTP and application notifications use the shared mailer. The production mailbox is `admin@wowshippings.com` through Google Workspace SMTP (`smtp.gmail.com:587`, required STARTTLS). Keep its app password only in `/opt/wowshipping/shared/server.env` as `SMTP_PASS`, set `EMAIL_DRY_RUN=false`, and match `EMAIL_FROM` / `SMTP_USER`. Sender name is WOW Shipping and replies return to the same mailbox. Existing notification preferences and shipment digest schedules remain in effect. Password authentication for provisioned accounts also remains available. Google, payment, store and courier integrations likewise require their own valid production credentials. Provider templates contain no credentials. Public demo access and live courier purchasing start disabled; they are separate explicit settings and no deployment verification purchases a shipment or charges a wallet.


## Verify email delivery

After updating the private environment file, restart the API through the existing PM2 configuration with `--update-env`. Use the deployed test command with the same environment to verify SMTP and send the branded OTP template:

```sh
cd /opt/wowshipping/current/server
DOTENV_CONFIG_PATH=/opt/wowshipping/shared/server.env /opt/wowshipping/runtime/bin/node -r dotenv/config dist/scripts/sendTestEmail.js recipient@example.com
```

The test subject is prefixed `[Test]`; its sample code is not a login credential. To test the actual authentication path, request a fresh code through `POST /api/auth/send-otp` with the intended recipient's email. Do not log OTP values or commit the app password. SMTP acceptance confirms handoff to the mail provider; check the recipient's inbox/spam folder for final placement.

Provider reference: [Google Workspace SMTP setup](https://knowledge.workspace.google.com/admin/gmail/send-email-from-a-printer-scanner-or-app).
