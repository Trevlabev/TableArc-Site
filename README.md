# TableArc Lite web launchpad

Public website repository; not a fork of the private TableArc engine. The existing GitHub Pages custom domain remains in place for the launchpad. No API credentials are requested until a certified browser runtime and same-origin gateway are deployed.

- index.html / style.css / launch.js: responsive, fail-closed release-aware launchpad
- runtime/release.json: pending release marker (replaced only by a certified build)
- infra/worker.mjs: proposed same-origin OpenAI BYOK gateway, no studio API key
- infra/wrangler.toml: staging Worker configuration; no production domain binding
- scripts/assemble.mjs: construct deployable static files with optional certified runtime
- docs/ENGINE_HANDOFF.md: contract for the private TableArc repository

Run `node --test infra/worker.test.mjs`, then `node scripts/assemble.mjs`. For a staging Worker deployment, authenticate Wrangler and run `npx wrangler deploy --config infra/wrangler.toml` after review. Do not move tablearc.site DNS until staging acceptance passes. See the handoff for release inputs. Do not publish private engine source, source maps, secrets, or proprietary assets without review.
