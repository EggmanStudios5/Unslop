import { STORAGE_KEYS } from "../config.js";
import { VoteAction, makeOverrideKey } from "./types.js";

// Ephemeral overrides created inside Private Browsing windows; never persisted to disk.
const incognitoOverrides = new Map();

export async function getOrCreateClientId() {
  const stored = await browser.storage.local.get(STORAGE_KEYS.clientId);
  const existing = stored?.[STORAGE_KEYS.clientId];
  if (typeof existing === "string" && existing.length >= 32) {
    return existing;
  }
  const fresh = crypto.randomUUID();
  await browser.storage.local.set({ [STORAGE_KEYS.clientId]: fresh });
  return fresh;
}

export async function getAllPersistedOverrides() {
  const stored = await browser.storage.local.get(STORAGE_KEYS.localOverrides);
  const raw = stored?.[STORAGE_KEYS.localOverrides];
  return raw && typeof raw === "object" ? raw : {};
}

/**
 * Returns local optimistic override ('flag' | 'unflag' | null).
 * In incognito tabs, checks ephemeral memory first, then falls back read-only
 * to persisted overrides so existing user protections still apply.
 */
export async function getLocalOverride(entityType, entityKey, isIncognito = false) {
  const key = makeOverrideKey(entityType, entityKey);
  if (isIncognito && incognitoOverrides.has(key)) {
    return incognitoOverrides.get(key);
  }
  const persisted = await getAllPersistedOverrides();
  const entry = persisted[key];
  return entry?.action ?? null;
}

export async function getLocalOverrideMap(isIncognito = false) {
  const persisted = await getAllPersistedOverrides();
  const map = new Map();
  for (const [k, v] of Object.entries(persisted)) {
    if (v?.action === VoteAction.FLAG || v?.action === VoteAction.UNFLAG) {
      map.set(k, v.action);
    }
  }
  if (isIncognito) {
    for (const [k, action] of incognitoOverrides.entries()) {
      map.set(k, action);
    }
  }
  return map;
}

/**
 * Records an optimistic flag/unflag locally.
 * Private window votes are stored strictly in memory and never written to disk.
 */
export async function setLocalOverride(entityType, entityKey, action, isIncognito = false) {
  if (action !== VoteAction.FLAG && action !== VoteAction.UNFLAG) {
    throw new Error(`invalid override action: ${action}`);
  }
  const key = makeOverrideKey(entityType, entityKey);
  if (isIncognito) {
    incognitoOverrides.set(key, action);
    return;
  }
  const persisted = await getAllPersistedOverrides();
  persisted[key] = {
    action,
    updatedAt: Date.now(),
  };
  await browser.storage.local.set({ [STORAGE_KEYS.localOverrides]: persisted });
}

export function clearIncognitoOverrides() {
  incognitoOverrides.clear();
}

export async function loadCachedSnapshot() {
  const data = await browser.storage.local.get([
    STORAGE_KEYS.snapshotMeta,
    STORAGE_KEYS.snapshotEntities,
    STORAGE_KEYS.snapshotImagesB64,
  ]);
  return {
    meta: data?.[STORAGE_KEYS.snapshotMeta] ?? null,
    entities: data?.[STORAGE_KEYS.snapshotEntities] ?? null,
    imagesB64: data?.[STORAGE_KEYS.snapshotImagesB64] ?? null,
  };
}

export async function saveCachedSnapshot({ meta, entities, imagesB64 }) {
  const payload = {};
  if (meta !== undefined) {
    payload[STORAGE_KEYS.snapshotMeta] = meta;
  }
  if (entities !== undefined) {
    payload[STORAGE_KEYS.snapshotEntities] = entities;
  }
  if (imagesB64 !== undefined) {
    payload[STORAGE_KEYS.snapshotImagesB64] = imagesB64;
  }
  await browser.storage.local.set(payload);
}
