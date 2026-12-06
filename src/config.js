/**
 * Default backend API and static snapshot CDN configuration.
 * Centralized here so self-hosted or community mirror URLs can be changed
 * in one place or wired to user preferences in a future release.
 */
export const DEFAULT_CONFIG = Object.freeze({
  apiBaseUrl: "https://api.unslop.example",
  snapshotManifestUrl: "https://snapshots.unslop.example/manifest.json",
  snapshotSyncIntervalMinutes: 360,
  lookupMode: "local_snapshot",
});

export const STORAGE_KEYS = Object.freeze({
  clientId: "unslop_client_id",
  localOverrides: "unslop_local_overrides",
  snapshotMeta: "unslop_snapshot_meta",
  snapshotEntities: "unslop_snapshot_entities",
  snapshotImagesB64: "unslop_snapshot_images_b64",
});

export async function getConfig() {
  return { ...DEFAULT_CONFIG };
}
