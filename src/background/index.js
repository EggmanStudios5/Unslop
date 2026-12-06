import { getConfig } from "../config.js";
import { buildBKTree, hammingDistance64 } from "../lookup/bktree.js";
import { createLookupProvider } from "../lookup/provider.js";
import {
  clearIncognitoOverrides,
  getLocalOverride,
  getLocalOverrideMap,
  setLocalOverride,
} from "../shared/storage.js";
import {
  EntityType,
  MessageType,
  VoteAction,
  WarningLevel,
  canonicalizeEntity,
  isValidChannelId,
  makeOverrideKey,
} from "../shared/types.js";
import { submitVote } from "./api_client.js";
import { clearIncognitoImageCache, hashImageUrl } from "./image_hasher.js";
import { SYNC_ALARM_NAME, ensureSyncAlarm, syncSnapshots } from "./snapshot_sync.js";

const CONTEXT_MENU_FLAG_DOMAIN = "unslop-flag-domain";
const CONTEXT_MENU_FLAG_IMAGE = "unslop-flag-image";
const IMAGE_HAMMING_THRESHOLD = 5;

const cfgPromise = getConfig();
const providerPromise = cfgPromise.then(async (cfg) => {
  const provider = createLookupProvider(cfg.lookupMode);
  if (typeof provider.setImageIndexBuilder === "function") {
    provider.setImageIndexBuilder(buildBKTree);
  }
  await provider.init();
  return provider;
});

async function getProvider() {
  return providerPromise;
}

function registerContextMenus() {
  browser.contextMenus.removeAll().finally(() => {
    browser.contextMenus.create({
      id: CONTEXT_MENU_FLAG_DOMAIN,
      title: "Flag this site as AI-generated (Unslop)",
      contexts: ["page"],
      documentUrlPatterns: ["http://*/*", "https://*/*"],
    });
    browser.contextMenus.create({
      id: CONTEXT_MENU_FLAG_IMAGE,
      title: "Flag this image as AI-generated (Unslop)",
      contexts: ["image"],
      documentUrlPatterns: ["http://*/*", "https://*/*"],
    });
  });
}

async function resolveWithOverride(entityType, entityKey, isIncognito, lookupFn) {
  const override = await getLocalOverride(entityType, entityKey, isIncognito);
  if (override === VoteAction.UNFLAG) {
    return null;
  }
  if (override === VoteAction.FLAG) {
    return {
      matched: true,
      level: WarningLevel.RED,
      source: "local_flag",
    };
  }
  return lookupFn();
}

async function handleCheckDomain(hostname, isIncognito) {
  let domain;
  try {
    domain = canonicalizeEntity(EntityType.DOMAIN, hostname);
  } catch {
    return { matched: false };
  }
  const provider = await getProvider();
  const hit = await resolveWithOverride(EntityType.DOMAIN, domain, isIncognito, () =>
    provider.checkDomain(domain)
  );
  if (!hit) {
    return { matched: false, entityKey: domain };
  }
  return {
    matched: true,
    entityType: EntityType.DOMAIN,
    entityKey: domain,
    level: hit.level,
    source: hit.source,
  };
}

async function handleCheckYouTube({ videoId, channelId }, isIncognito) {
  const provider = await getProvider();

  let canonVideo = null;
  if (videoId) {
    try {
      canonVideo = canonicalizeEntity(EntityType.YOUTUBE_VIDEO, videoId);
    } catch {
      canonVideo = null;
    }
  }

  let canonChannel = null;
  if (isValidChannelId(channelId)) {
    canonChannel = channelId.trim();
  }

  let videoHit = null;
  if (canonVideo) {
    const hit = await resolveWithOverride(EntityType.YOUTUBE_VIDEO, canonVideo, isIncognito, () =>
      provider.checkYouTubeVideo(canonVideo)
    );
    if (hit) {
      videoHit = {
        matched: true,
        entityType: EntityType.YOUTUBE_VIDEO,
        entityKey: canonVideo,
        level: hit.level,
        source: hit.source,
      };
    }
  }

  let channelHit = null;
  if (canonChannel) {
    const hit = await resolveWithOverride(EntityType.YOUTUBE_CHANNEL, canonChannel, isIncognito, () =>
      provider.checkYouTubeChannel(canonChannel)
    );
    if (hit) {
      channelHit = {
        matched: true,
        entityType: EntityType.YOUTUBE_CHANNEL,
        entityKey: canonChannel,
        level: hit.level,
        source: hit.source,
      };
    }
  }

  return {
    matched: Boolean(videoHit || channelHit),
    primary: videoHit ?? channelHit ?? null,
    video: videoHit,
    channel: channelHit,
  };
}

async function handleCheckYouTubeBatch({ videos = [], channels = [] }, isIncognito) {
  const provider = await getProvider();
  await provider.init();
  const overrides = await getLocalOverrideMap(isIncognito);

  const videoResults = {};
  for (const rawId of videos) {
    let vid;
    try {
      vid = canonicalizeEntity(EntityType.YOUTUBE_VIDEO, rawId);
    } catch {
      continue;
    }
    const ov = overrides.get(makeOverrideKey(EntityType.YOUTUBE_VIDEO, vid));
    if (ov === VoteAction.UNFLAG) {
      continue;
    }
    if (ov === VoteAction.FLAG) {
      videoResults[vid] = { matched: true, level: WarningLevel.RED, source: "local_flag" };
      continue;
    }
    const hit = await provider.checkYouTubeVideo(vid);
    if (hit) {
      videoResults[vid] = hit;
    }
  }

  const channelResults = {};
  for (const rawCid of channels) {
    if (!isValidChannelId(rawCid)) {
      continue;
    }
    const cid = rawCid.trim();
    const ov = overrides.get(makeOverrideKey(EntityType.YOUTUBE_CHANNEL, cid));
    if (ov === VoteAction.UNFLAG) {
      continue;
    }
    if (ov === VoteAction.FLAG) {
      channelResults[cid] = { matched: true, level: WarningLevel.RED, source: "local_flag" };
      continue;
    }
    const hit = await provider.checkYouTubeChannel(cid);
    if (hit) {
      channelResults[cid] = hit;
    }
  }

  return { videos: videoResults, channels: channelResults };
}

async function handleCheckImage(imageUrl, isIncognito) {
  const hashHex = await hashImageUrl(imageUrl, { isIncognito });
  if (!hashHex) {
    return { matched: false, hash: null };
  }

  const overrides = await getLocalOverrideMap(isIncognito);
  const exactOv = overrides.get(makeOverrideKey(EntityType.IMAGE, hashHex));
  if (exactOv === VoteAction.UNFLAG) {
    return { matched: false, hash: hashHex };
  }
  if (exactOv === VoteAction.FLAG) {
    return {
      matched: true,
      entityType: EntityType.IMAGE,
      entityKey: hashHex,
      hash: hashHex,
      distance: 0,
      level: WarningLevel.RED,
      source: "local_flag",
    };
  }

  const queryBig = BigInt("0x" + hashHex);
  const imagePrefix = `${EntityType.IMAGE}:`;
  let fuzzyUnflagged = false;
  let bestLocalFlag = null;

  for (const [key, action] of overrides.entries()) {
    if (!key.startsWith(imagePrefix)) {
      continue;
    }
    const candidateHex = key.slice(imagePrefix.length);
    if (!/^[0-9a-f]{16}$/.test(candidateHex)) {
      continue;
    }
    const dist = hammingDistance64(queryBig, BigInt("0x" + candidateHex));
    if (dist <= IMAGE_HAMMING_THRESHOLD) {
      if (action === VoteAction.UNFLAG) {
        fuzzyUnflagged = true;
      } else if (
        action === VoteAction.FLAG &&
        (!bestLocalFlag || dist < bestLocalFlag.distance)
      ) {
        bestLocalFlag = { hash: candidateHex, distance: dist };
      }
    }
  }

  if (fuzzyUnflagged) {
    return { matched: false, hash: hashHex };
  }
  if (bestLocalFlag) {
    return {
      matched: true,
      entityType: EntityType.IMAGE,
      entityKey: bestLocalFlag.hash,
      hash: hashHex,
      distance: bestLocalFlag.distance,
      level: WarningLevel.RED,
      source: "local_flag",
    };
  }

  const provider = await getProvider();
  const hit = await provider.checkImageHash(queryBig, IMAGE_HAMMING_THRESHOLD);
  if (!hit) {
    return { matched: false, hash: hashHex };
  }

  if (overrides.get(makeOverrideKey(EntityType.IMAGE, hit.hash)) === VoteAction.UNFLAG) {
    return { matched: false, hash: hashHex };
  }

  return {
    matched: true,
    entityType: EntityType.IMAGE,
    entityKey: hit.hash,
    hash: hashHex,
    distance: hit.distance,
    level: WarningLevel.RED,
    source: hit.source,
  };
}

async function notifyTabStateUpdated(tabId, payload) {
  if (typeof tabId !== "number") {
    return;
  }
  try {
    await browser.tabs.sendMessage(tabId, {
      type: MessageType.STATE_UPDATED,
      ...payload,
    });
  } catch {
    // Tab may not have a content script injected (e.g., privileged about: page).
  }
}

async function handleSubmitVote(msg, senderTab) {
  const isIncognito = Boolean(msg.isIncognito ?? senderTab?.incognito);
  const canonicalKey = canonicalizeEntity(msg.entityType, msg.entityKey);

  // Instant optimistic local state update before network call.
  await setLocalOverride(msg.entityType, canonicalKey, msg.action, isIncognito);

  const targetTabId = msg.tabId ?? senderTab?.id;
  await notifyTabStateUpdated(targetTabId, {
    entityType: msg.entityType,
    entityKey: canonicalKey,
    action: msg.action,
  });

  const remoteResult = await submitVote({
    entityType: msg.entityType,
    entityKey: canonicalKey,
    action: msg.action,
    channelId: msg.channelId ?? null,
  });

  return {
    localApplied: true,
    entityType: msg.entityType,
    entityKey: canonicalKey,
    action: msg.action,
    remoteResult,
  };
}

// Top-level MV3 non-persistent event page listeners.
browser.runtime.onInstalled.addListener(async () => {
  registerContextMenus();
  await ensureSyncAlarm();
  const provider = await getProvider();
  await syncSnapshots({ provider });
});

browser.runtime.onStartup.addListener(async () => {
  registerContextMenus();
  await ensureSyncAlarm();
  const provider = await getProvider();
  const status = await provider.getStatus();
  const staleMs = (await getConfig()).snapshotSyncIntervalMinutes * 60 * 1000;
  if (!status.lastSyncedAt || Date.now() - status.lastSyncedAt >= staleMs) {
    await syncSnapshots({ provider });
  }
});

browser.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm?.name === SYNC_ALARM_NAME) {
    const provider = await getProvider();
    await syncSnapshots({ provider });
  }
});

browser.windows.onRemoved.addListener(async () => {
  try {
    const wins = await browser.windows.getAll();
    if (!wins.some((w) => w.incognito)) {
      clearIncognitoOverrides();
      clearIncognitoImageCache();
    }
  } catch {
    // Ignore window enumeration errors.
  }
});

browser.contextMenus.onClicked.addListener(async (info, tab) => {
  const isIncognito = Boolean(tab?.incognito);

  if (info.menuItemId === CONTEXT_MENU_FLAG_DOMAIN) {
    const rawUrl = info.pageUrl || tab?.url;
    if (!rawUrl) {
      return;
    }
    let hostname;
    try {
      hostname = canonicalizeEntity(EntityType.DOMAIN, new URL(rawUrl).hostname);
    } catch {
      return;
    }
    await handleSubmitVote(
      {
        entityType: EntityType.DOMAIN,
        entityKey: hostname,
        action: VoteAction.FLAG,
        tabId: tab?.id,
        isIncognito,
      },
      tab
    );
    return;
  }

  if (info.menuItemId === CONTEXT_MENU_FLAG_IMAGE && info.srcUrl) {
    const hashHex = await hashImageUrl(info.srcUrl, { isIncognito });
    if (!hashHex) {
      return;
    }
    await handleSubmitVote(
      {
        entityType: EntityType.IMAGE,
        entityKey: hashHex,
        action: VoteAction.FLAG,
        tabId: tab?.id,
        isIncognito,
      },
      tab
    );
  }
});

browser.runtime.onMessage.addListener((msg, sender) => {
  const isIncognito = Boolean(msg?.isIncognito ?? sender?.tab?.incognito);

  switch (msg?.type) {
    case MessageType.CHECK_DOMAIN:
      return handleCheckDomain(msg.hostname, isIncognito);

    case MessageType.CHECK_YOUTUBE:
      return handleCheckYouTube(
        { videoId: msg.videoId, channelId: msg.channelId },
        isIncognito
      );

    case MessageType.CHECK_YOUTUBE_BATCH:
      return handleCheckYouTubeBatch(
        { videos: msg.videos, channels: msg.channels },
        isIncognito
      );

    case MessageType.CHECK_IMAGE:
      return handleCheckImage(msg.imageUrl, isIncognito);

    case MessageType.SUBMIT_VOTE:
      return handleSubmitVote(msg, sender?.tab);

    case MessageType.GET_SYNC_STATUS:
      return getProvider().then((p) => p.getStatus());

    case MessageType.SYNC_NOW:
      return getProvider().then((provider) => syncSnapshots({ provider, force: true }));

    default:
      return Promise.resolve({ error: "unknown_message_type" });
  }
});
