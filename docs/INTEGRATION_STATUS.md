# Dual target integration handoff — 2026-12-04

Engine now provides build:lite, acceptance:lite and audit:lite-artifact, plus scripts/prepareLiteCandidate.mjs. The private CI artifact is named tablearc-lite-FULL_SHA and contains dist-lite and lite-release-candidate.json. The site verifier independently checks file sizes and hashes and rejects forbidden files. It does not approve publication.

Use the private workflow template in PRIVATE_RELEASE_WORKFLOW.yml, preferably after the current engine CI finishes to avoid cancellation. The engine remains the only gameplay source. Prepare-only has no Cloudflare credential requirement and retains an assembled private artifact. Before publishing, configure protected GitHub environments and scoped Cloudflare secrets, enable candidate access protection, review asset licenses and public JS exposure, and perform real provider acceptance. No DNS cutover until production is verified. The workflow template is not installed or executed merely by being present here.

Staging shell verification at site commit 94a7634 passed: https://github.com/Trevlabev/TableArc-Site/actions/runs/47401880882. The staging shell is not the candidate runtime.
