# Shared runtime release contract

Keep Trevlabev/TableArc master authoritative. Do not maintain a second application fork. TableArc-Site owns the launchpad and gateway only; the empty TableArc-Lite repo is not required. Existing GitHub Pages is static and cannot run the gateway.

## Engine integration
- Preserve npm run build and Electron packaging. Add an explicit Lite Vite mode with base './' (served at /runtime/) and separate output directory dist-lite. No duplicate domain systems or UI.
- In the existing provider registry and platform boundary, expose OpenAI only in Lite, disable Ollama and desktop-only voice/filesystem commands. Route both /openai/v1/chat/completions and /openai/v1/responses via same-origin /api/openai/v1/...; preserve response format, cancellation, error normalization, workflow policy. Keep API key in memory only, not localStorage, IndexedDB, export, URL, telemetry or logs. Clear on disconnect/reload. Test both API styles.
- Reuse existing campaign persistence envelope and migration logic; browser storage already exists. Test quota/recovery, save/import/export and portability; migrate to IndexedDB behind the storage adapter if size requires. Never change save schema merely for a target.
- Ensure UI works without window.tablearcDesktop and its legacy alias; browser Blob exports and file input replace desktop IPC. No desktop-only asset paths; check maps, rules, sprites and licenses. Explicit desktop-only affordance messaging.
- Run existing CI on master; add web parity acceptance covering Foundry, Live DM, character, rules, recap/debug, maps/combat, saves, provider failure/cancellation, mobile layout, credential leakage. No live model calls in ordinary deterministic CI.
- Produce dist-lite and release metadata from the same tested commit. Existing desktop and web builds are separate artifacts of one source revision; production Lite stays on last green certified artifact while master develops. Do not automatically publish failing commits or private sources. A private CI deployment job can check out the site shell and assemble its artifact using a least-privilege read-only source credential or approved artifact transfer; do not copy private code into public GitHub.
- Review licenses, bundle contents, credentials, and sourcemaps before public browser release. Browser-delivered JavaScript is inspectable even when the source repo is private.

## Assembly and deployment
From this repository: `node scripts/assemble.mjs /path/to/dist-lite VERSION COMMIT_SHA` only after acceptance. It creates dist/runtime and the release marker. Without arguments it creates only a pending launchpad. The assembler does not certify tests; operator/CI must enforce that gate. Deploy Worker to staging first; smoke-test same-origin API and runtime with a disposable funded test key. Add abuse throttling at Cloudflare edge, monitor without logging headers or bodies, configure domain and validate DNS/TLS only after successful staging. Preserve current Pages domain until cutover; rollback to previous known-good Worker version.

## Initial limitations
Worker gateway supports non-streaming OpenAI text completion and Responses only, not arbitrary URLs, image/audio or local models. Body and output limits need calibration against real TableArc workflows. Origin validation is not authentication or rate limiting; edge limits remain required before public gateway launch. No production runtime or Worker is deployed by adding these files alone.

## Release lane clarification
See [RELEASE_OPERATIONS.md](RELEASE_OPERATIONS.md). Keep the Git-connected staging shell separate from certified runtime promotion; the production Worker must never receive shell-only automatic deploys.
