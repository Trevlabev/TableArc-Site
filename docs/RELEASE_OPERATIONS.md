# Lite release operations

## Isolation
The existing Git-connected tablearc-lite-staging Worker is a shell/gateway integration lane. Its ordinary main-branch build is intentionally pending and never contains private engine assets. Do not attach the public domain to this lane or use it as the permanent candidate runtime lane: ordinary site deployments overwrite its assets. Certified runtime releases go to a separate manually/CI deployed candidate Worker (use infra/wrangler.candidate.toml, with its own rate-limit namespace) and ultimately tablearc-lite-production. The latter must not be connected to the website's automatic shell-only build.

## Release input contract
The private TableArc CI job must produce a browser artifact from the same SHA that passed shared engine and web acceptance. Transfer the artifact into a private release job, never into this public source repository. Check out the website repo at a reviewed immutable SHA, use Node 24, run its gateway tests and assemble: node scripts/assemble.mjs /absolute/path/to/dist-lite VERSION COMMIT_SHA. The release marker is generated from these inputs; it is not cryptographic certification. The private job must check the artifact's provenance, licenses, private-source/secret exposure, source maps, and that all acceptance gates passed.

## Promotion
1. Deploy candidate using reviewed Wrangler 4.36+ (pin the version in private CI). Use a dedicated scoped Cloudflare deployment token stored in the private CI environment; no model API key required for deployments. Do not expose this token to pull requests or public repo workflows.
2. Run node scripts/smoke-deployment.mjs https://CANDIDATE/ ready COMMIT_SHA. This check is credential-free; run configured-provider gameplay acceptance separately using a disposable project key. Do not log request bodies or keys. Verify response shape and actual campaign operations.
3. Only after candidate acceptance and approval, deploy the exact same assembled dist and Worker source to the separate production Worker using infra/wrangler.production.toml. Keep production independent of the shell auto-deploy. Serialize promotions in private CI; record engine SHA, site SHA, artifact hash and Cloudflare deployment/version IDs.
4. Verify production using the same smoke command. Cut over tablearc.site only after TLS and DNS verification; do not alter current Pages DNS during staging.
5. On regression, roll back to previous known-good Worker version using Cloudflare Deployments or wrangler rollback. Do not rebuild a mutable branch to roll back. Save schema compatibility is a separate release gate. Cloudflare asset version skew may affect tabs open across rollout; advise reload after export backup.

## Security
Worker limit: 40 requests/minute per ingress IP per Cloudflare location; approximate, not an account-wide cap or an authentication mechanism. Namespace IDs 1840391/1840392/1840393 selected for this project, verify no collision in account. Use Cloudflare additional abuse controls, budgets and monitoring as needed; do not rely on BYOK alone. No studio inference key. Health verifies binding presence, not actual OpenAI availability. Static headers apply to Worker assets, not GitHub Pages. Runtime CSP must be tested with actual engine assets before enforcement. No public live inference until credential handling and configured-provider acceptance pass. A browser-supplied key remains accessible to scripts in that page; session-only storage reduces persistence, not XSS risk.

## Credential-free staging check
node scripts/smoke-deployment.mjs https://tablearc-lite-staging.grenkappa459.workers.dev/ pending

## Current limits
Production config and smoke checks are prepared, not deployed. The final private-engine CI promotion job depends on W1-W4 output and an authorized Cloudflare deployment token. Existing staging auto-deploy can continue without DNS changes. No public runtime until the private source artifact is certified.

## Automated staging verification
The Lite staging live verification workflow checks the deployed shell commit using WORKERS_CI_COMMIT_SHA, the gateway binding and missing-key/cross-origin behavior. It retries for a bounded period to accommodate the independent Cloudflare build. No API key or paid request is needed. A failed run is evidence of a staging verification problem, not automatically proof that Cloudflare deployment failed. Production and candidate remain separate.

## Optional owner sign-in

Configure only two Worker secrets: `TABLEARC_OWNER_PASSWORD` (at least eight characters; use a unique randomly generated password) and `TABLEARC_OWNER_OPENAI_KEY` (dedicated OpenAI project key). No signing secret is required. Wrangler provisions the SQLite-backed `OWNER_SESSIONS` Durable Object namespace via the included migration on deployment. Each Worker has its own namespace; no manual KV/database setup. Existing signed cookies are invalidated by this upgrade. An old signing secret, if configured, can be removed after successful migration.

Login creates a random 256-bit opaque cookie, HttpOnly, Secure, SameSite=Strict, with 30-day absolute expiry. Only its digest and expiration are kept in strongly consistent server-side storage, limited to 20 current sessions per origin. The oldest session is evicted at capacity. Logout revokes the stored token before acknowledging success, including copied cookies. An already admitted upstream request may finish. Rotation of password or API key invalidates sessions when the new configuration is observed; do not restore old secrets. The browser sends no upstream key in owner mode. Storage failure denies owner access; BYOK remains independent. Per-IP login throttle remains 5/minute, with a durable global per-origin limit of 20 attempts per five minutes. Owner inference retains the prior model, body, token and approximate rate limits; these are not a hard spend cap.

Validate candidate migration and cookie revocation on real Cloudflare infrastructure before production promotion. Never add secrets to the public repo or Vite build. See Cloudflare Durable Objects migration documentation for rollback restrictions: retaining the new class and binding is necessary for later deployments unless explicitly migrating/deleting it.

## Provider transport reliability

The gateway has a bounded 180-second upstream deadline aligned with the engine's per-request adventure-generation budget. This is not a guarantee that the network or provider will respond within that interval. Errors expose only controlled codes: session invalid, owner upstream key rejected, personal key missing/malformed or rejected, owner request limit, upstream access/model/quota errors, timeout (504), connection failure (502), or client cancellation (499). Upstream error bodies remain suppressed. Owner authentication, model allowlist, token and body caps, rate limits, fixed origin and no-store behavior remain unchanged. A valid owner session does not prove the server key is accepted by OpenAI. Test real inference separately; never place an API key in logs or source.

### Read-only provider diagnostic
POST `/api/provider/diagnostics` accepts only `{model}` and shares the existing same-origin, owner-session/BYOK and throttling controls. It performs a fixed OpenAI model metadata lookup with a 15-second deadline, not inference; success proves model visibility, not generation quota or response completion. Results contain only controlled status, stage, elapsed time, model and credential mode. No upstream response body is returned. Keep production promotion and real-inference certification separate.

### Sanitized provider telemetry
Candidate and production enable Workers Logs with automatic invocation logs disabled. Explicit provider logs contain only generated correlation ID, operation class, HTTP status and elapsed time until the response is handed off. The correlation ID is also returned as X-TableArc-Request-Id. Neither request contents, authentication headers, model IDs, upstream error bodies nor IP addresses are explicitly logged. Cloudflare can still collect its normal service metadata; verify account retention, ingestion cost and access controls. The elapsed value is not an end-to-end response-body completion metric.
