const MIN_IMAGE_DIM = 150;
const MAX_IMAGE_BYTES = 15 * 1024 * 1024; // 15 MiB guardrail
const MAX_CONCURRENT_JOBS = 3;
const LRU_MAX_ENTRIES = 1000;
const INCOGNITO_LRU_MAX_ENTRIES = 250;

// Precomputed 32x8 cosine basis for frequencies u = 1..8, samples x = 0..31.
const COS_32x8 = new Float64Array(8 * 32);
for (let u = 1; u <= 8; u++) {
  for (let x = 0; x < 32; x++) {
    COS_32x8[(u - 1) * 32 + x] = Math.cos(((2 * x + 1) * u * Math.PI) / 64);
  }
}

class BoundedLRU {
  constructor(maxEntries) {
    this.maxEntries = maxEntries;
    this.map = new Map();
  }

  has(key) {
    return this.map.has(key);
  }

  get(key) {
    if (!this.map.has(key)) {
      return undefined;
    }
    const val = this.map.get(key);
    this.map.delete(key);
    this.map.set(key, val);
    return val;
  }

  set(key, val) {
    if (this.map.has(key)) {
      this.map.delete(key);
    }
    this.map.set(key, val);
    if (this.map.size > this.maxEntries) {
      const oldestKey = this.map.keys().next().value;
      this.map.delete(oldestKey);
    }
  }

  clear() {
    this.map.clear();
  }
}

const normalHashCache = new BoundedLRU(LRU_MAX_ENTRIES);
const incognitoHashCache = new BoundedLRU(INCOGNITO_LRU_MAX_ENTRIES);
const inFlight = new Map();

let activeJobs = 0;
const jobWaiters = [];

function runThrottled(taskFn) {
  return new Promise((resolve, reject) => {
    const run = async () => {
      activeJobs++;
      try {
        resolve(await taskFn());
      } catch (err) {
        reject(err);
      } finally {
        activeJobs--;
        const next = jobWaiters.shift();
        if (next) {
          next();
        }
      }
    };

    if (activeJobs < MAX_CONCURRENT_JOBS) {
      run();
    } else {
      jobWaiters.push(run);
    }
  });
}

let sharedCanvas = null;
let sharedCtx = null;

function getCanvas32() {
  if (sharedCtx) {
    return sharedCtx;
  }
  if (typeof OffscreenCanvas === "function") {
    sharedCanvas = new OffscreenCanvas(32, 32);
  } else if (typeof document !== "undefined") {
    sharedCanvas = document.createElement("canvas");
    sharedCanvas.width = 32;
    sharedCanvas.height = 32;
  } else {
    throw new Error("no 2D canvas surface available in background context");
  }
  sharedCtx = sharedCanvas.getContext("2d", { willReadFrequently: true });
  sharedCtx.imageSmoothingEnabled = true;
  if ("imageSmoothingQuality" in sharedCtx) {
    sharedCtx.imageSmoothingQuality = "high";
  }
  return sharedCtx;
}

/**
 * Implements phash-dct32-v1 per API_CONTRACT.md:
 *   1. BT.601 grayscale luminance over 32x32 RGBA pixels
 *   2. Separable 2D DCT-II extracting u=1..8, v=1..8 (64 AC coefficients)
 *   3. Median threshold -> 64-bit MSB-first hex hash (rejecting degenerate all-0/all-1)
 */
export function computePHashDCT32(rgbaBytes) {
  if (!rgbaBytes || rgbaBytes.length < 32 * 32 * 4) {
    return null;
  }

  const lum = new Float64Array(32 * 32);
  for (let i = 0; i < 1024; i++) {
    const p = i * 4;
    lum[i] = 0.299 * rgbaBytes[p] + 0.587 * rgbaBytes[p + 1] + 0.114 * rgbaBytes[p + 2];
  }

  // Row pass: 32 rows x 8 frequencies (v = 1..8)
  const rowDCT = new Float64Array(32 * 8);
  for (let y = 0; y < 32; y++) {
    const rowOffset = y * 32;
    const outOffset = y * 8;
    for (let vIdx = 0; vIdx < 8; vIdx++) {
      const cosOffset = vIdx * 32;
      let sum = 0;
      for (let x = 0; x < 32; x++) {
        sum += lum[rowOffset + x] * COS_32x8[cosOffset + x];
      }
      rowDCT[outOffset + vIdx] = sum;
    }
  }

  // Column pass: 8 frequencies (u = 1..8) x 8 frequencies (v = 1..8)
  const ac = new Float64Array(64);
  for (let uIdx = 0; uIdx < 8; uIdx++) {
    const cosOffset = uIdx * 32;
    const acOffset = uIdx * 8;
    for (let vIdx = 0; vIdx < 8; vIdx++) {
      let sum = 0;
      for (let y = 0; y < 32; y++) {
        sum += rowDCT[y * 8 + vIdx] * COS_32x8[cosOffset + y];
      }
      ac[acOffset + vIdx] = sum;
    }
  }

  const sorted = Float64Array.from(ac).sort();
  const median = (sorted[31] + sorted[32]) / 2;

  let hash = 0n;
  for (let i = 0; i < 64; i++) {
    hash = (hash << 1n) | (ac[i] > median ? 1n : 0n);
  }

  const hex = hash.toString(16).padStart(16, "0");
  if (hex === "0000000000000000" || hex === "ffffffffffffffff") {
    return null;
  }
  return hex;
}

export function clearIncognitoImageCache() {
  incognitoHashCache.clear();
}

/**
 * Fetches an image URL inside the MV3 background script (bypassing page CORS),
 * enforces >= 150x150px dimensions, computes phash-dct32-v1, and caches in LRU.
 */
export async function hashImageUrl(rawUrl, { isIncognito = false } = {}) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return null;
  }

  const normalizedUrl = url.toString();
  const cache = isIncognito ? incognitoHashCache : normalHashCache;
  if (cache.has(normalizedUrl)) {
    return cache.get(normalizedUrl);
  }

  const flightKey = `${isIncognito ? "1" : "0"}:${normalizedUrl}`;
  if (inFlight.has(flightKey)) {
    return inFlight.get(flightKey);
  }

  const promise = runThrottled(async () => {
    let bitmap = null;
    try {
      const resp = await fetch(normalizedUrl, {
        credentials: "omit",
        cache: "force-cache",
      });
      if (!resp.ok) {
        return null;
      }

      const contentLenHeader = resp.headers.get("Content-Length");
      if (contentLenHeader) {
        const len = Number(contentLenHeader);
        if (Number.isFinite(len) && len > MAX_IMAGE_BYTES) {
          return null;
        }
      }

      const blob = await resp.blob();
      if (!blob || blob.size === 0 || blob.size > MAX_IMAGE_BYTES) {
        return null;
      }

      bitmap = await createImageBitmap(blob);
      if (bitmap.width < MIN_IMAGE_DIM || bitmap.height < MIN_IMAGE_DIM) {
        cache.set(normalizedUrl, null);
        return null;
      }

      const ctx = getCanvas32();
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, 32, 32);
      ctx.drawImage(bitmap, 0, 0, 32, 32);
      const imageData = ctx.getImageData(0, 0, 32, 32);

      const hex = computePHashDCT32(imageData.data);
      cache.set(normalizedUrl, hex);
      return hex;
    } catch {
      return null;
    } finally {
      if (bitmap) {
        try {
          bitmap.close();
        } catch {
          // Ignore close errors.
        }
      }
      inFlight.delete(flightKey);
    }
  });

  inFlight.set(flightKey, promise);
  return promise;
}
