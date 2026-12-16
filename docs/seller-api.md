# Seller API documentation

The seller's Tools menu and Settings → API & Integrations open `/developers/api`.
The old `/api/docs` URL redirects there from Express because Nginx sends `/api/*`
to the API process. `/settings/api-integration` also redirects to the docs.

The public specification is `/api/docs/openapi.json` on the backend API host.
Its production server URL uses `API_PUBLIC_URL`, falling back to `CLIENT_URL`.
The docs use `VITE_API_URL` for requests and specification links. Never put a
seller access token, password or courier credential in the documentation.

Request templates live in `server/src/data/sellerApiExamples.ts`. The docs render
those templates from OpenAPI, so the JSON bodies and cURL examples use the same
source. Replace UUIDs, dates and quoted charges before making real calls. Auth
uses the existing password/OTP bearer-token flow; refresh requires the `rt`
httpOnly cookie. Separate API keys are not issued by this implementation.

Domestic weights are grams; international package weights are kg. The
international calculator does not book. Draft creation is separate from the
final courier quote, price acceptance and live booking.

Run `node --import tsx --test server/src/tests/apiDocs.test.ts` from the repository
root to check routing, OpenAPI/card parity and examples against input validators.
