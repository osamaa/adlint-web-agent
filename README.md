# AdLint Web Agent

A fresh, MIT-licensed static bilingual English/Arabic creative preflight desk for MENA marketers, built as an Open Agentic Web MVP Profile 0.3 site for the Cognizant Open Agentic Web Challenge.

Deterministic checks are a preflight aid — not an ad-approval, rejection, compliance or legal guarantee.

## Problem

MENA marketing teams often adapt one creative across 9:16 Stories, 1:1 square, 4:5 Feed, 16:9 video and 300×250 display, in English and Arabic. A creative can be rejected or cropped for avoidable reasons: wrong ratio or resolution, a file over the platform limit, a call to action hidden under the platform interface, copy over a character limit or recommendation, or mixed Arabic/Latin text with punctuation that reads poorly in RTL. Many preflight tools are English-first, upload creative to a server, or blur official platform limits with guesswork.

AdLint Web Agent makes the first pass local, keyless and transparent: every number says whether it is an **official requirement**, an **official recommendation**, or an **editorial** preflight heuristic.

## What it does

### Keyless deterministic desk (works with no account, no upload and no key)

1. **Placement specs**: aspect ratio, resolution, file format, media type, file size, video/animated-GIF duration and character limits for placements covering 9:16, 1:1, 4:5, 16:9 and 300×250, from the shipped `data/ad-specs.json`.
   - **Official requirements** (for example Google Demand Gen maximum copy lengths, exact 300×250 dimensions, 150 KB display limit, Meta file-size/dimension/ratio technical requirements) fail when unmet.
   - **Official recommendations** (Meta Ads Guide "Text recommendations": Instagram Stories/Feed primary text 125 chars; Instagram Feed headline 40 chars; Facebook Feed primary 50–150 chars and headline 27 chars) warn when exceeded and never hard-fail.
   - **Editorial guides** (other text limits, safe-zone percentages where no official percentage is published, 20%/35% overlay coverage, rough image text-like threshold, Arabic readability ratio) generally warn; the editorial overlay coverage ceiling can fail at 35% and the editorial 16:9 video resolution floor can fail at 640×360 (clearly tagged editorial). The rough image text-like heuristic never fails.
   - Every check carries requirement/recommendation/editorial provenance; checks tied to a snapshotted source link that source, while some editorial heuristics have no external source link.
2. **Multi-placement comparison**: select one or more placements for the same creative and copy. A summary list shows pass/warn/fail for each selected placement; clicking a row switches the detailed preview and active scorecard. Exports include every selected placement (summary table + per-placement results in Markdown and JSON). The single-placement `adlint_preflight` bridge action is unchanged in scope and accepts no media bytes.
3. **Issue-first scorecard**: failures and warnings are surfaced first with their associated Fix Writer suggestions inline. Passed and not-analysed checks are collapsed in a `<details>` block, with their source citations still accessible when expanded. Markdown/JSON export buttons sit directly below the scorecard summary near the top of the panel.
4. **Safe zone and overlay text coverage**: the preview canvas draws the creative, a safe-zone mask/outline and an overlay copy preview. The overlay coverage estimate is the union area of rendered overlay headline/CTA bounding boxes divided by creative area. It is labelled as a heuristic, excludes text baked into uploaded media, and does not claim OCR. The 20%/35% warning/fail thresholds are explicitly editorial.
5. **Browser-only rough image text-like heuristic**: distinct from overlay bounding boxes, the browser inspects the creative pixels on a canvas (downscaled grayscale edge/local-contrast block clustering) and reports a rough text-like region percentage. It is labelled "rough heuristic, not OCR" and never fails a creative (warn at the editorial 20% threshold, pass below). Where pixels are not analysed — bridge/headless/agent calls with metadata only — the check reports **unknown/not analysed**, never 0%. No media bytes are sent to the bridge or actions.
6. **Bilingual EN/AR reviewer**: language/direction detection (RTL/LTR), official character limits with recommendation-vs-requirement handling, editorial Arabic length guidance, mixed Arabic/Latin script without bidi isolation, ASCII punctuation in Arabic (`?`, `,`, `;`), repeated punctuation, mixed digit styles and repeated tatweel. Arabic inputs use `dir="auto"` and sample chips use `dir="auto"`; canvas text renders RTL.
7. **Fix Writer**: deterministic suggested rewrites (trim to limits, replace ASCII punctuation in Arabic, isolate Latin runs with bidi isolates, reduce overlay copy) and layout/media fixes. Each suggestion is associated with its check and appears in the issue card; text suggestions can be applied locally with a button. Nothing is overwritten silently.
8. **Local exports**: Markdown and JSON reports built in the browser from all selected placements, provenance, sources and the current optional LLM flags (if any). Downloads are user-triggered local Blob downloads; no upload, no server write, no keys in exports. Markdown escaping neutralizes injected raw links/images/HTML/newlines/pipes from user or model text while preserving trusted snapshot citation links.

### Original fictional bilingual samples

Four original fictional artworks and five sample choices for the made-up **Nabta Botanicals** brand ship with the site:

| Sample | Placement | Purpose |
| --- | --- | --- |
| EN · 9:16 Stories | Instagram Stories 9:16, 1440×2560 | Clean pass example in English |
| EN · 9:16 long caption | Instagram Stories 9:16, 1440×2560 | Reuses the EN 9:16 artwork with a longer caption that triggers a recommendation warning, not a hard failure |
| AR · 9:16 Stories | Instagram Stories 9:16, 1440×2560 | Arabic RTL warnings: mixed Latin product name + ASCII `?`, Fix Writer suggestions |
| AR · 4:5 Feed | Instagram Feed 4:5, 1440×1800 | Clean Arabic RTL 4:5 example |
| EN · 4:5 Feed | Instagram Feed 4:5, 1440×1800 | English 4:5 example |

The artwork and copy were created for this project (`assets/samples/src/*.svg` → PNG). There are no third-party logos, trademarks or client assets.

### Optional LLM policy-risk review — clearly separated

- The deterministic desk never calls an LLM and never makes a third-party request in keyless mode.
- A separate optional panel becomes enabled only after the visitor adds their own API key in the reference runtime's **⚙ AI model settings** panel. It calls the selected router through the runtime's `LlmClient`.
- The prompt includes the selected placement, language and copy fields, plus the rules from the dated `data/policy-snapshot.json`. Every returned flag must carry an existing `rule_id` and the exact verified `source_url` from the snapshot. Any flag with an unknown rule, missing claim/reason or ungrounded/unverified URL is rejected and counted, not rendered.
- Output is always labelled **OPTIONAL LLM · ADVISORY** and says it is not legal advice and gives no compliance, approval or ad-law assurance.
- **Stale-response guard**: every draft change increments a draft revision and clears the policy result. An optional review request captures its draft revision and placement; a late success or error is discarded unless the revision and placement still match. Exports include only the current review; a later copy edit clears the panel and omits old flags from downloads.
- No live model inference is required for the deterministic desk or included in this package. The optional LLM path was verified against a local mock router; that mock harness is not included.

### Key handling and storage — truthful behavior

- AdLint's own page code never logs, exports, sends to peers or intentionally persists API keys. Optional requests use the runtime's `LlmClient`, and keys are never placed in URLs, manifests, prompts, action arguments or downloads. The local server's request log records only boolean `authorization` presence, cookie names and `Origin`, never header/cookie values.
- **The reference runtime is copied unchanged and does its own storage** (`runtime/byok.js`): saved BYOK setups are kept in origin-scoped `localStorage` on every origin — including GitHub Pages, where other repositories/pages on the same origin such as `https://osamaa.github.io/` can read it — and, on loopback hosts (`localhost`, `127.0.0.1`, `[::1]`), also mirrored to a host cookie `nsweb_byok_profiles_v1` so setups follow local ports. On loopback, the browser sends that cookie with requests to that host — including to the AdLint static server — and **any page on the same host name can read it**. This is a shared-origin risk on loopback cookie use and on shared-origin `localStorage` such as GitHub Pages; use only a small low-limit key, delete the setup and close the tab when done. The active tab keeps the setup in memory until the tab closes.
- No analytics, telemetry, remote fonts or third-party scripts exist.

### Agentic web publication

- `agent-manifest.json`, `adlint.hocon` → `adlint.network.json`, `links.json`, `agent-mcp.json`, `.well-known/nsdeploy.json`, `.well-known/nsdeploy-agent.json`, `bridge/action-bridge.html`, `bridge/agent-manifest.json`, `bridge/bridge-actions.js`.
- Network `adlint`, front agent `adlint_front_man`, and **five model-driven specialist agents** backed by deterministic read-only tools:
  - `adlint_spec_reviewer` → `website_adlint_spec_check` (placement specs, media fields, character limits; recommendation vs requirement provenance)
  - `adlint_safe_zone_reviewer` → `website_adlint_safe_zone_check` (safe-zone fit, overlay coverage, rough image text-like unknown/pass/warn)
  - `adlint_bilingual_reviewer` → `website_adlint_bilingual_review`
  - `adlint_policy_reviewer` → `website_adlint_policy_snapshot`
  - `adlint_fix_writer` → `website_adlint_fix_writer`
- Seven website actions, all `effect: "read"`:
  - `adlint_preflight` — full deterministic preflight; the **only** action shared through `bridge/` (`availability: "bridge"`, `callerOrigins: ["*"]`), single-placement, no media bytes.
  - `adlint_read_draft` — current desk draft + selected placement summaries + placement catalog, local-only.
  - plus `adlint_bilingual_review`, `adlint_policy_snapshot`, `adlint_fix_writer`, `adlint_spec_check`, `adlint_safe_zone_check` (local-only).
- `peer_policy.mode` is `closed`; `allowed_peers` is empty; no outbound peer or MCP calls.
- Optional A2A Agent Card not published: the static bundle has no hosted A2A endpoint.

### Local separate-origin proof and what is not included

The bridge in `bridge/` implements the real `nsdeploy-actions-v1` postMessage/MessageChannel cross-origin protocol and shares only the read-only, metadata-only `adlint_preflight` action. A separate-origin static storefront and a headless browser/mock-router harness were used during development to verify that protocol (including a simulated publish confirmation with zero network requests). The local-only storefront is not included because it is a separate-origin demonstration that is not part of the deployable static site; the cross-origin bridge implementation itself is included, while the browser and mock harnesses are not.

## Quick start

Requirements: Node.js 22 or newer. No `npm install` and no npm dependencies.

Run from the repository root:

```shell
# Serve the site under /adlint-web-agent/ with CSP and CORS headers on public artifacts
node tools/serve.mjs
# Open http://127.0.0.1:8081/adlint-web-agent/

# Run the included Node unit and action/network tests
node --test "tests/*.test.mjs"

# Optional upstream conformance check (requires network access to clone the pinned upstream repo)
node tools/official-check.mjs
```

`npm run serve`, `npm test` and `npm run check` are aliases for the three commands above.

The local server sends:

- `Access-Control-Allow-Origin: *` on public agent artifacts (`agent-manifest.json`, `adlint.network.json`, `links.json`, `agent-mcp.json`, `.well-known/nsdeploy.json`, `.well-known/nsdeploy-agent.json`, `bridge/agent-manifest.json`) and the open data pack (`data/ad-specs.json`, `data/policy-snapshot.json`, `data/samples.json`).
- A strict page CSP header: `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self'; connect-src 'self' <listed LLM routers> http://127.0.0.1:* http://localhost:*; frame-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'; require-trusted-types-for 'script'; trusted-types agentify-website`. (`style-src 'unsafe-inline'` is needed because the unchanged runtime sets a few inline style attributes; scripts are same-origin only.)
- Bridge page CSP replaces `frame-ancestors 'self'` with `frame-ancestors *` and sends no `X-Frame-Options`.
- Reference worker CSP on `runtime/sandbox-worker.js`: `default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'`.

### Static hosting and GitHub Pages fallback

- `index.html` includes a restrictive `<meta http-equiv="Content-Security-Policy">` **before** its stylesheet/icon/scripts, mirroring the page CSP directives (meta CSP cannot set `frame-ancestors`).
- `.nojekyll` is included for GitHub Pages so static files are served directly.
- **GitHub Pages limitations:** Pages cannot set custom response headers. The meta CSP covers only the main page; it cannot set the worker CSP on `runtime/sandbox-worker.js`, the bridge `frame-ancestors *` policy, or `Access-Control-Allow-Origin: *` as custom headers (Pages' own CORS behavior must be verified on the hosted URL). For full MVP header behavior, use a host that supports custom headers (or verify Pages headers carefully). Checks to run against a chosen host:
  - `curl -I <public>/adlint-web-agent/agent-manifest.json` → check `Access-Control-Allow-Origin: *`.
  - `curl -I <public>/adlint-web-agent/` → check CSP header/meta.
  - `curl -I <public>/adlint-web-agent/bridge/action-bridge.html` → check framing allowed (no blocking `frame-ancestors`, no `X-Frame-Options`).
  - `curl -I <public>/adlint-web-agent/runtime/sandbox-worker.js` → worker CSP (where host supports headers).
- Use HTTPS in production. Subpath `/adlint-web-agent/` is supported by relative imports and the local server.

## Open data pack and provenance

Snapshots are dated **2026-12-14**. Source citations and retrieval dates are stored with each entry in `data/ad-specs.json` and `data/policy-snapshot.json`.

### Placement specification sources

- Meta Ads Guide — Instagram Stories image: `https://www.facebook.com/business/ads-guide/image/instagram-story`
- Meta Ads Guide — Instagram Stories video: `https://www.facebook.com/business/ads-guide/video/instagram-story`
- Meta Ads Guide — Instagram Feed image: `https://www.facebook.com/business/ads-guide/image/instagram-feed`
- Meta Ads Guide — Facebook Feed image: `https://www.facebook.com/business/ads-guide/image/facebook-feed`
- Meta Ads Guide — Facebook Feed video: `https://www.facebook.com/business/ads-guide/video/facebook-feed`
- Meta Business Help Center — text overlays and safe zones: `https://www.facebook.com/business/help/980593475366490`
- Meta Business Help Center — aspect ratios: `https://www.facebook.com/business/help/103816146375741`
- Google Ads Help — uploaded display ad specs: `https://support.google.com/google-ads/answer/1722096?hl=en`
- Google Ads Help — Demand Gen creative specs: `https://support.google.com/google-ads/answer/13704860?hl=en`
- Google Ads Help — Demand Gen campaign/text specs: `https://support.google.com/google-ads/answer/17091672?hl=en`

### Policy snapshot sources

- Google Ads Misrepresentation: `https://support.google.com/adspolicy/answer/6020955?hl=en`
- Google Ads Healthcare and medicines: `https://support.google.com/adspolicy/answer/176031?hl=en`
- Google Ads Legal requirements: `https://support.google.com/adspolicy/answer/6023676?hl=en`
- LinkedIn Advertising Policies: `https://www.linkedin.com/legal/ads-policy`
- Meta Advertising Standards index: `https://transparency.meta.com/policies/ad-standards/`

### `data/ad-specs.json`

- 10 public sources from Meta and Google.
- Placements: `meta_ig_stories_9x16`, `meta_ig_feed_4x5`, `meta_fb_feed_4x5`, `google_demandgen_1x1`, `google_demandgen_16x9`, `google_display_300x250`.
- Meta's Ads Guide publishes its text values under **"Text recommendations"**; those are marked `enforcement: "recommendation"` and warn when exceeded. Google's Demand Gen limits are listed as "Maximum length" and marked `enforcement: "requirement"` and fail when exceeded. Editorial values are marked `provenance: "editorial"`.
- Editorial assumptions (not platform rules): 20% warn / 35% fail overlay coverage, 20% rough image text-like warn, 80% file-size headroom warning, 90% near-limit warning, Arabic readability at 80% of the placement maximum, 5% safe-zone edges where no percentage is published, binary MB/KB units, Unicode code-point counting. A fail is a snapshotted rule signal, not a rejection prediction; a pass is not an approval assurance.

### `data/policy-snapshot.json`

- 5 verified public policy sources with 12 rules carrying `source_id`, risk hint, summary and review prompt. Flags are informational, not legal advice; no compliance, approval or ad-law assurance is provided.
- `validatePolicyFlags` in `core/adlint-core.mjs` accepts only flags whose `rule_id` exists and whose `source_url` exactly equals a verified snapshot source URL.

## Architecture and file map

```text
  index.html, styles.css         # static responsive desk, CSP meta, assistant mount, method/sources
  .nojekyll                      # GitHub Pages fallback
  site.js                        # mounts reference runtime, exposes optional engine ready promise
  site-actions.js                # registers seven read-only local actions
  adlint.hocon                   # source of truth for adlint.network.json
  adlint.network.json            # generated network configuration
  agent-manifest.json            # compliant manifest (network, router, peer policy, actions.agentTools)
  links.json, agent-mcp.json, .well-known/
  bridge/
    action-bridge.html           # generated by official build
    agent-manifest.json          # generated by official build
    bridge-actions.js            # shares only adlint_preflight (read, bridge, callerOrigins ["*"])
  runtime/                       # reference runtime copied UNCHANGED (39 files, Apache-2.0)
  core/
    adlint-core.mjs              # pure deterministic core: checks, layout, coverage, bilingual, fixes, grounding, escaping, formatting
    preflight-action.mjs         # shared preflight action definition + data imports
    action-schemas.mjs           # schemas for read-only actions
  data/
    ad-specs.json, policy-snapshot.json, samples.json
  js/
    app.js                       # pure page state (multi-placement, draft revision, policy guard)
    desk-ui.js                   # DOM/canvas UI, issue-first scorecard, optional LLM panel, downloads
    image-analysis.js            # browser-only rough image text-like heuristic
  assets/
    icons/favicon.svg
    samples/                     # original generated PNG samples
    samples/src/                 # original hand-authored SVG sources
  tests/                         # Node tests (core + actions/network)
  tools/
    serve.mjs                    # local static server: subpath, CORS, CSP, bridge framing, safe logs
    official-check.mjs           # pinned upstream conformance check and runtime diff
  upstream-provenance.json       # pinned upstream commit and runtime file hashes
  NOTICE, LICENSE, runtime/LICENSE.txt
```

### Pure deterministic core

`core/adlint-core.mjs` has no DOM, network, timer, randomness or key access. The page calls it with canvas-measured text boxes per placement; the site actions/bridge use its deterministic text-width estimate. Both paths run the same pure functions and are compared in tests. `runSpecCheck` / `runSafeZoneCheck` return scoped subsets of the same checks for the two specialist agents.

### Agent network

- Front agent `adlint_front_man` is model-driven, can call deterministic read-only tools `website_adlint_preflight` and `website_adlint_read_draft`, and delegates to five model-driven specialists with plain `request` delegation (no AAOSA).
- `adlint_spec_reviewer` calls the deterministic `website_adlint_spec_check` tool.
- `adlint_safe_zone_reviewer` calls the deterministic `website_adlint_safe_zone_check` tool.
- `adlint_bilingual_reviewer` calls the deterministic `website_adlint_bilingual_review` tool.
- `adlint_policy_reviewer` reads the deterministic `website_adlint_policy_snapshot` tool and applies only snapshot rules/URLs in its advisory answer.
- `adlint_fix_writer` calls the deterministic `website_adlint_fix_writer` tool.
- All seven actions are read-only deterministic tools. No model writes, no irreversible actions, no publishing.

## Reuse disclosure and licenses

- **Prior AdLint concept only:** The AdLint name/concept came from the task brief. No code, data, design, prompts, copy or client material from any prior AdLint or client project was used. All page, core, test, tooling and sample artwork code is fresh MIT work.
- **Reference runtime:** `runtime/` is copied byte-for-byte unchanged from `https://github.com/cognizant-ai-labs/agentic-web` commit `be495ff20bb06af2034dd466513d21cba6d7f4e5`, path `skills/agentify-website/runtime/`, under Apache License 2.0 (`runtime/LICENSE.txt`). See `NOTICE` and `upstream-provenance.json`.
- **Public sources:** Meta and Google specification/policy pages and LinkedIn/Meta policy pages are cited in the data pack with URLs and retrieval dates; they are not bundled. No third-party logos or trademarks are used in the demo.
- **No third-party scripts, fonts, analytics or npm packages** are used by the site.
- **License:** the project is MIT-licensed (`LICENSE`); the unchanged reference runtime remains Apache-2.0 (`runtime/LICENSE.txt`), with notices in `NOTICE`.

## Honest limits and boundaries

- Snapshots age. Platform specs and policies vary by objective, market, account and product; always verify the linked official source before launching. A fail is not a promise of platform rejection; a pass or warning is not an approval assurance.
- Official requirement vs official recommendation vs editorial is shown on every check. Only the cited Meta 9:16 guide gives official safe-zone percentages (14% top, 35% bottom, 6% sides). Other percentages and the 20%/35% coverage thresholds are editorial heuristics, not platform rules. Character counts use Unicode code points; platform counters may differ. MB/KB are treated as binary units.
- The overlay coverage estimate is bounding-box geometry for rendered overlay copy, not OCR; it does not detect text baked into uploaded media. The separate image text-like heuristic is a rough browser pixel heuristic, not OCR; it can misestimate bright/textured photos, never fails a creative, and is unknown/not analysed when pixels are not available (bridge/headless actions, no media bytes).
- Optional LLM flags are advisory; models can miss issues or false-positive. Ungrounded links are rejected, but grounded flags are still only prompts for human review. This is not legal advice and provides no ad-law, scam-detection, compliance or approval assurance. No live model inference is required or included; the optional LLM panel was tested against a local mock router.
- BYOK storage is the unchanged reference runtime's behavior: origin `localStorage` on every origin (including shared GitHub Pages origins such as `https://osamaa.github.io/`, where other pages/repositories on the same origin can read it) plus a loopback host cookie shared across host ports that any page on that host can read. Delete the setup and close the tab; the active tab keeps using the setup until closed. The local static server can receive the loopback cookie header after setup; it logs only cookie names, never values. Use a small low-limit key and delete the setup after use.
- The local separate-origin storefront demo used to verify the cross-origin bridge protocol is not included; the read-only bridge action implementation is included and remains single-placement and metadata-only (media bytes never cross the bridge).
- The CSP allows inline **styles** (needed by the unchanged runtime) and loopback LLM routers for local BYOK testing; scripts are same-origin only. GitHub Pages cannot set custom response headers; use the meta CSP fallback and verify host headers carefully.
