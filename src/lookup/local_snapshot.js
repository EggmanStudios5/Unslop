import { loadCachedSnapshot } from "../shared/storage.js";
import { WarningLevel } from "../shared/types.js";
import { LookupProvider } from "./base.js";

function decodeBase64ToBytes(b64) {
  if (!b64 || typeof b64 !== "string") {
    return new Uint8Array(0);
  }
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function decodeBigEndianHashes(b64) {
  const bytes = decodeBase64ToBytes(b64);
  const count = Math.floor(bytes.byteLength / 8);
  const out = new BigUint64Array(count);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < count; i++) {
    out[i] = view.getBigUint64(i * 8, false);
  }
  return out;
}

function toHashBigInt(hashHexOrBigInt) {
  if (typeof hashHexOrBigInt === "bigint") {
    return hashHexOrBigInt;
  }
  if (typeof hashHexOrBigInt === "string" && /^[0-9a-f]{16}$/i.test(hashHexOrBigInt.trim())) {
    return BigInt("0x" + hashHexOrBigInt.trim().toLowerCase());
  }
  return null;
}

export class LocalSnapshotProvider extends LookupProvider {
  constructor() {
    super();
    this.initialized = false;
    this.initPromise = null;
    this.meta = null;
    this.domains = new Set();
    this.youtubeVideos = new Set();
    this.channelsRed = new Set();
    this.channelsOrange = new Set();
    this.imageHashes = new BigUint64Array(0);
    this.imageHashSet = new Set();
    this.imageIndex = null;
    this.imageIndexBuilder = null;
  }

  /**
   * Hook used by Phase 4 to attach a BK-tree builder over BigUint64Array
   * without changing consumers of LookupProvider.
   */
  setImageIndexBuilder(builderFn) {
    this.imageIndexBuilder = builderFn;
    if (this.initialized && typeof builderFn === "function") {
      this.imageIndex = builderFn(this.imageHashes);
    }
  }

  async init() {
    if (this.initialized) {
      return;
    }
    if (!this.initPromise) {
      this.initPromise = this.reload().finally(() => {
        this.initPromise = null;
      });
    }
    await this.initPromise;
  }

  async reload() {
    const { meta, entities, imagesB64 } = await loadCachedSnapshot();
    this.meta = meta ?? null;

    this.domains = new Set(Array.isArray(entities?.domains) ? entities.domains : []);
    this.youtubeVideos = new Set(
      Array.isArray(entities?.youtube_videos) ? entities.youtube_videos : []
    );
    this.channelsRed = new Set(
      Array.isArray(entities?.youtube_channels?.red) ? entities.youtube_channels.red : []
    );
    this.channelsOrange = new Set(
      Array.isArray(entities?.youtube_channels?.orange) ? entities.youtube_channels.orange : []
    );

    this.imageHashes = decodeBigEndianHashes(imagesB64);
    this.imageHashSet = new Set();
    for (let i = 0; i < this.imageHashes.length; i++) {
      this.imageHashSet.add(this.imageHashes[i]);
    }
    if (typeof this.imageIndexBuilder === "function") {
      this.imageIndex = this.imageIndexBuilder(this.imageHashes);
    } else {
      this.imageIndex = null;
    }

    this.initialized = true;
  }

  async checkDomain(hostname) {
    await this.init();
    if (!hostname || !this.domains.has(hostname)) {
      return null;
    }
    return {
      matched: true,
      level: WarningLevel.RED,
      source: "snapshot",
    };
  }

  async checkYouTubeVideo(videoId) {
    await this.init();
    if (!videoId || !this.youtubeVideos.has(videoId)) {
      return null;
    }
    return {
      matched: true,
      level: WarningLevel.RED,
      source: "snapshot",
    };
  }

  async checkYouTubeChannel(channelId) {
    await this.init();
    if (!channelId) {
      return null;
    }
    if (this.channelsRed.has(channelId)) {
      return {
        matched: true,
        level: WarningLevel.RED,
        source: "snapshot",
      };
    }
    if (this.channelsOrange.has(channelId)) {
      return {
        matched: true,
        level: WarningLevel.ORANGE,
        source: "snapshot",
      };
    }
    return null;
  }

  async checkImageHash(hashHexOrBigInt, maxDistance = 5) {
    await this.init();
    const target = toHashBigInt(hashHexOrBigInt);
    if (target === null) {
      return null;
    }

    if (this.imageIndex && typeof this.imageIndex.search === "function") {
      const hit = this.imageIndex.search(target, maxDistance);
      if (!hit) {
        return null;
      }
      return {
        matched: true,
        level: WarningLevel.RED,
        distance: hit.distance,
        hash: hit.hash.toString(16).padStart(16, "0"),
        source: "snapshot",
      };
    }

    if (this.imageHashSet.has(target)) {
      return {
        matched: true,
        level: WarningLevel.RED,
        distance: 0,
        hash: target.toString(16).padStart(16, "0"),
        source: "snapshot",
      };
    }
    return null;
  }

  async getStatus() {
    await this.init();
    return {
      mode: "local_snapshot",
      ready: this.initialized,
      snapshotId: this.meta?.snapshotId ?? null,
      generatedAt: this.meta?.generatedAt ?? null,
      lastSyncedAt: this.meta?.lastSyncedAt ?? null,
      lastError: this.meta?.lastError ?? null,
      counts: {
        domains: this.domains.size,
        youtubeVideos: this.youtubeVideos.size,
        channelsRed: this.channelsRed.size,
        channelsOrange: this.channelsOrange.size,
        images: this.imageHashes.length,
      },
    };
  }
}
