# Private document storage

The production bucket is `tatoz`; this application uses only the `wow-ship/`
object prefix. It is a folder inside the bucket, not a second bucket. Keep the
bucket private. Browser downloads go through authenticated API routes, so public
bucket access and browser-to-R2 CORS are unnecessary.

Set `S3_ENDPOINT`, `S3_REGION=auto`, `S3_ACCESS_KEY_ID`,
`S3_SECRET_ACCESS_KEY`, `S3_BUCKET=tatoz`, and `S3_KEY_PREFIX=wow-ship`
in `/opt/wowshipping/shared/server.env`. Credentials stay outside Git. The
Cloudflare management API token is not needed for S3 operations.

The shared storage service covers domestic KYC, cancelled cheques, support and
weight evidence, branding assets, shipping labels, invoices, manifests and stored
billing exports. International compliance documents use authenticated encryption
before upload; PostgreSQL retains a versioned integrity reference. Preserve the
existing `STORE_CREDENTIALS_KEY` in secure backups along with PostgreSQL backups.
SkyNet's short-lived signed document route reads the same encrypted files.

KYC uploads receive unique keys and previews use the current saved reference.
Replacing a rejected file keeps the earlier object for audit/history; do not apply
a blanket bucket lifecycle rule to active compliance documents. International
carrier PDF caches are separated by the confirmed booking response so a rebooking
cannot silently reuse a previous label.

After deploying the backend, migrate existing non-demo international file bytes:

```sh
cd /opt/wowshipping/current
DOTENV_CONFIG_PATH=/opt/wowshipping/shared/server.env node server/dist/scripts/migrateInternationalDocumentsToStorage.js
```

Run as `wowshipping-app` with the deployment's Node runtime in PATH. The migration
uploads, reads back and verifies each file before changing its database reference.
It is resumable; old inline encrypted documents remain readable during rollout.
Take a database backup first. No table recreation or reference-data reseed is needed.
Files formerly stored in a different bucket require copying from that bucket before
changing storage settings; a database key alone does not transfer an object.

Tests: `npx tsx --test server/src/tests/documentStorage.test.ts` covers prefix
containment, encrypted round trips, integrity, owner binding, legacy reads, changed
booking caches and provider PDF validation. Verify live authenticated KYC and
shipment downloads after deployment. Storage tests do not create courier bookings.
