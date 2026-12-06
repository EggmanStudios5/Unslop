import { LookupProvider } from "./base.js";
import { LocalSnapshotProvider } from "./local_snapshot.js";

export { LookupProvider };

/**
 * Documented placeholder for future CDN-cached k-anonymity lookups:
 *   - Video IDs: 4-char SHA-256 prefix buckets
 *   - Image hashes: four 16-bit chunk buckets for fuzzy matching
 */
export class KAnonymityLookupProvider extends LookupProvider {
  constructor(options = {}) {
    super();
    this.videoPrefixTemplate = options.videoPrefixTemplate ?? null;
    this.imageBucketTemplate = options.imageBucketTemplate ?? null;
  }

  async getStatus() {
    return {
      mode: "k_anonymity",
      ready: Boolean(this.videoPrefixTemplate && this.imageBucketTemplate),
    };
  }
}

export function createLookupProvider(mode = "local_snapshot", options = {}) {
  if (mode === "k_anonymity") {
    return new KAnonymityLookupProvider(options);
  }
  return new LocalSnapshotProvider();
}
