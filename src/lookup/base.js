/**
 * Abstract lookup seam. Consumers depend only on this interface so passive
 * local-snapshot reads can later be swapped to CDN k-anonymity lookups
 * without changing background handlers or content scripts.
 */
export class LookupProvider {
  async init() {}
  async reload() {}

  async checkDomain(_hostname) {
    return null;
  }

  async checkYouTubeVideo(_videoId) {
    return null;
  }

  async checkYouTubeChannel(_channelId) {
    return null;
  }

  async checkImageHash(_hashHexOrBigInt, _maxDistance = 5) {
    return null;
  }

  async getStatus() {
    return { mode: "none", ready: false };
  }
}
