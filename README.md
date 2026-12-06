# Unslop Browser Extension (Firefox MV3)

Open-source, privacy-first Firefox extension (licensed under **AGPL-3.0**, see [LICENSE](./LICENSE)) that crowdsources flagging and hiding AI-generated websites, YouTube videos, YouTube channels, and images.

## Privacy & Architecture

- **Read/Write Split:** Passive browsing makes **zero live API requests**. The extension periodically downloads static, gzipped community snapshots via `browser.alarms` and checks domains, YouTube videos, YouTube channels, and 64-bit perceptual image hashes (`phash-dct32-v1`, matched via a local BK-tree within Hamming distance `<= 5`) 100% locally in memory.
- **Image Hashing Guardrails:** Viewport images (`>= 150×150px`) are discovered via `IntersectionObserver` + capture-phase `load` events (no global image `MutationObserver`), fetched and hashed in the MV3 background script via `OffscreenCanvas` (bypassing page CORS without leaking cookies), throttled to bounded queues, and cached in bounded in-memory LRUs. Right-clicking any image lets you flag it by hash alone—raw images and image URLs are never uploaded.
- **Explicit Writes Only:** Network requests to the write API are sent only when you click **Flag** or **Unflag**, protected by a lightweight client-side Proof-of-Work challenge.
- **Private Browsing Safe:** Optimistic flags and unflags made in Private Windows are kept strictly in ephemeral memory for that session and are never persisted to `browser.storage.local`.
- **Zero-Build Vanilla JS:** No bundlers, transpilers, or external runtime dependencies—easy to audit for Mozilla AMO review.
- **Contract:** Implements [API_CONTRACT.md](./API_CONTRACT.md) (`Contract-Version: 1.0`).

## Configuration

Default backend API and static snapshot CDN URLs are centralized in [`src/config.js`](./src/config.js):

- `DEFAULT_CONFIG.apiBaseUrl`
- `DEFAULT_CONFIG.snapshotManifestUrl`
- `DEFAULT_CONFIG.snapshotSyncIntervalMinutes`

## Local Development in Firefox

1. Open `about:debugging#/runtime/this-firefox` in Firefox.
2. Click **Load Temporary Add-on...**.
3. Select [`manifest.json`](./manifest.json).

## Packaging for AMO

```bash
zip -r unslop-extension.zip manifest.json assets src LICENSE README.md API_CONTRACT.md
```
