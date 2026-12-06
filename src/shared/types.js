export const EntityType = Object.freeze({
  DOMAIN: "domain",
  YOUTUBE_VIDEO: "youtube_video",
  YOUTUBE_CHANNEL: "youtube_channel",
  IMAGE: "image",
});

export const VoteAction = Object.freeze({
  FLAG: "flag",
  UNFLAG: "unflag",
});

export const ChannelState = Object.freeze({
  NONE: "NONE",
  ORANGE: "ORANGE",
  RED: "RED",
});

export const WarningLevel = Object.freeze({
  RED: "RED",
  ORANGE: "ORANGE",
});

export const MessageType = Object.freeze({
  CHECK_DOMAIN: "CHECK_DOMAIN",
  CHECK_YOUTUBE: "CHECK_YOUTUBE",
  CHECK_YOUTUBE_BATCH: "CHECK_YOUTUBE_BATCH",
  CHECK_IMAGE: "CHECK_IMAGE",
  SUBMIT_VOTE: "SUBMIT_VOTE",
  GET_TAB_STATUS: "GET_TAB_STATUS",
  GET_PAGE_CONTEXT: "GET_PAGE_CONTEXT",
  GET_SYNC_STATUS: "GET_SYNC_STATUS",
  SYNC_NOW: "SYNC_NOW",
  STATE_UPDATED: "STATE_UPDATED",
});

const DOMAIN_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const IPV4_RE = /^(?:\d{1,3}\.){3}\d{1,3}$/;
const YT_VIDEO_RE = /^[A-Za-z0-9_-]{11}$/;
const YT_CHANNEL_RE = /^UC[A-Za-z0-9_-]{22}$/;
const IMAGE_HASH_RE = /^[0-9a-f]{16}$/;

export function canonicalizeEntity(entityType, rawKey) {
  if (typeof rawKey !== "string") {
    throw new Error("entity key must be a string");
  }
  const trimmed = rawKey.trim();

  switch (entityType) {
    case EntityType.DOMAIN: {
      let host = trimmed.toLowerCase();
      if (host.endsWith(".")) {
        host = host.slice(0, -1);
      }
      if (!host || host.length > 253) {
        throw new Error("domain length must be between 1 and 253 characters");
      }
      if (/[:/\\?#\s@]/.test(host)) {
        throw new Error("domain must be a bare hostname without scheme, port, or path");
      }
      if (IPV4_RE.test(host)) {
        throw new Error("domain must not be an IP address");
      }
      if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) {
        throw new Error("local domains are not allowed");
      }
      if (!DOMAIN_RE.test(host)) {
        throw new Error("domain must be a valid fully-qualified hostname");
      }
      return host;
    }

    case EntityType.YOUTUBE_VIDEO: {
      if (!YT_VIDEO_RE.test(trimmed)) {
        throw new Error("youtube_video must be an 11-character YouTube video ID");
      }
      return trimmed;
    }

    case EntityType.YOUTUBE_CHANNEL: {
      if (!YT_CHANNEL_RE.test(trimmed)) {
        throw new Error("youtube_channel must be a 24-character canonical UC... channel ID");
      }
      return trimmed;
    }

    case EntityType.IMAGE: {
      const hex = trimmed.toLowerCase();
      if (!IMAGE_HASH_RE.test(hex)) {
        throw new Error("image must be a 16-character lowercase hex perceptual hash");
      }
      if (hex === "0000000000000000" || hex === "ffffffffffffffff") {
        throw new Error("degenerate constant image hash rejected");
      }
      return hex;
    }

    default:
      throw new Error(`unsupported entity_type: ${entityType}`);
  }
}

export function isValidChannelId(channelId) {
  return typeof channelId === "string" && YT_CHANNEL_RE.test(channelId.trim());
}

export function makeOverrideKey(entityType, entityKey) {
  return `${entityType}:${entityKey}`;
}
