import { getConfig } from "../config.js";
import { loadCachedSnapshot, saveCachedSnapshot } from "../shared/storage.js";

export const SYNC_ALARM_NAME = "unslop-snapshot-sync";

let inFlightSync = null;

export async function ensureSyncAlarm() {
  const cfg = await getConfig();
  const existing = await browser.alarms.get(SYNC_ALARM_NAME);
  if (!existing) {
    browser.alarms.create(SYNC_ALARM_NAME, {
      periodInMinutes: Math.max(15, Number(cfg.snapshotSyncIntervalMinutes) || 360),
    });
  }
}

function bytesToHex(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

function encodeBytesToBase64(bytes) {
  const chunkSize = 0x8000;
  const parts = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(""));
}

async function sha256Hex(bytes) {
  const buf = await crypto.subtle.digest("SHA-256", bytes);
  return bytesToHex(new Uint8Array(buf));
}

function isGzipBytes(bytes) {
  return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

async function gunzipIfNeeded(bytes) {
  if (!isGzipBytes(bytes)) {
    return bytes;
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  const decompressed = await new Response(stream).arrayBuffer();
  return new Uint8Array(decompressed);
}

function parseImagesBinary(rawBytes) {
  if (rawBytes.byteLength < 12) {
    throw new Error("images.bin truncated header");
  }
  if (
    rawBytes[0] !== 0x55 ||
    rawBytes[1] !== 0x53 ||
    rawBytes[2] !== 0x4c ||
    rawBytes[3] !== 0x50
  ) {
    throw new Error("images.bin invalid magic header");
  }
  if (rawBytes[4] !== 1 || rawBytes[5] !== 1) {
    throw new Error(`unsupported images.bin format/algo: v${rawBytes[4]} a${rawBytes[5]}`);
  }
  const view = new DataView(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength);
  const count = view.getUint32(8, false);
  const expectedLen = 12 + count * 8;
  if (rawBytes.byteLength !== expectedLen) {
    throw new Error(`images.bin length mismatch: got ${rawBytes.byteLength}, expected ${expectedLen}`);
  }
  return encodeBytesToBase64(rawBytes.subarray(12));
}

async function fetchBinaryAndVerify(url, expectedSha256) {
  const resp = await fetch(url, { cache: "no-store" });
  if (!resp.ok) {
    throw new Error(`snapshot fetch failed (${resp.status}) for ${url}`);
  }
  const bytes = new Uint8Array(await resp.arrayBuffer());
  if (isGzipBytes(bytes) && expectedSha256) {
    const actual = await sha256Hex(bytes);
    if (actual !== expectedSha256.toLowerCase()) {
      throw new Error(`snapshot SHA-256 mismatch for ${url}`);
    }
  }
  return gunzipIfNeeded(bytes);
}

export async function syncSnapshots({ provider, force = false } = {}) {
  if (inFlightSync) {
    return inFlightSync;
  }

  inFlightSync = (async () => {
    const cfg = await getConfig();
    const cached = await loadCachedSnapshot();
    const prevMeta = cached.meta ?? {};

    try {
      const headers = {};
      if (!force && prevMeta.etag) {
        headers["If-None-Match"] = prevMeta.etag;
      }

      const manifestResp = await fetch(cfg.snapshotManifestUrl, {
        headers,
        cache: "no-store",
      });

      if (manifestResp.status === 304) {
        const nextMeta = {
          ...prevMeta,
          lastSyncedAt: Date.now(),
          lastError: null,
        };
        await saveCachedSnapshot({ meta: nextMeta });
        return { updated: false, status: await provider?.getStatus?.() };
      }

      if (!manifestResp.ok) {
        throw new Error(`manifest HTTP ${manifestResp.status}`);
      }

      const manifest = await manifestResp.json();
      if (manifest?.schema_version !== 1) {
        throw new Error(`unsupported snapshot schema_version: ${manifest?.schema_version}`);
      }

      const entitiesMeta = manifest.files?.entities;
      const imagesMeta = manifest.files?.images;
      if (!entitiesMeta?.path || !imagesMeta?.path) {
        throw new Error("manifest missing entities or images file metadata");
      }

      let nextEntities = cached.entities;
      let nextImagesB64 = cached.imagesB64;
      let updated = false;

      if (force || !nextEntities || prevMeta.entitiesSha256 !== entitiesMeta.sha256) {
        const entitiesUrl = new URL(entitiesMeta.path, cfg.snapshotManifestUrl).toString();
        const rawEntities = await fetchBinaryAndVerify(entitiesUrl, entitiesMeta.sha256);
        const parsed = JSON.parse(new TextDecoder().decode(rawEntities));
        if (!Array.isArray(parsed?.domains) || !Array.isArray(parsed?.youtube_videos)) {
          throw new Error("invalid entities snapshot structure");
        }
        nextEntities = parsed;
        updated = true;
      }

      if (force || typeof nextImagesB64 !== "string" || prevMeta.imagesSha256 !== imagesMeta.sha256) {
        const imagesUrl = new URL(imagesMeta.path, cfg.snapshotManifestUrl).toString();
        const rawImages = await fetchBinaryAndVerify(imagesUrl, imagesMeta.sha256);
        nextImagesB64 = parseImagesBinary(rawImages);
        updated = true;
      }

      const nextMeta = {
        snapshotId: manifest.snapshot_id ?? null,
        generatedAt: manifest.generated_at ?? null,
        etag: manifestResp.headers.get("ETag") ?? prevMeta.etag ?? null,
        entitiesSha256: entitiesMeta.sha256 ?? null,
        imagesSha256: imagesMeta.sha256 ?? null,
        lastSyncedAt: Date.now(),
        lastError: null,
      };

      await saveCachedSnapshot({
        meta: nextMeta,
        entities: nextEntities,
        imagesB64: nextImagesB64,
      });

      if (updated && provider) {
        await provider.reload();
      }

      return { updated, status: await provider?.getStatus?.() };
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      await saveCachedSnapshot({
        meta: {
          ...prevMeta,
          lastError: errorMsg,
        },
      });
      return {
        updated: false,
        error: errorMsg,
        status: await provider?.getStatus?.(),
      };
    } finally {
      inFlightSync = null;
    }
  })();

  return inFlightSync;
}
