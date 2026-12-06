(() => {
  "use strict";

  const EntityType = Object.freeze({
    DOMAIN: "domain",
    YOUTUBE_VIDEO: "youtube_video",
    YOUTUBE_CHANNEL: "youtube_channel",
    IMAGE: "image",
  });

  const VoteAction = Object.freeze({
    FLAG: "flag",
    UNFLAG: "unflag",
  });

  const WarningLevel = Object.freeze({
    RED: "RED",
    ORANGE: "ORANGE",
  });

  const MessageType = Object.freeze({
    CHECK_DOMAIN: "CHECK_DOMAIN",
    CHECK_YOUTUBE: "CHECK_YOUTUBE",
    CHECK_YOUTUBE_BATCH: "CHECK_YOUTUBE_BATCH",
    CHECK_IMAGE: "CHECK_IMAGE",
    SUBMIT_VOTE: "SUBMIT_VOTE",
    GET_PAGE_CONTEXT: "GET_PAGE_CONTEXT",
    STATE_UPDATED: "STATE_UPDATED",
  });

  function canonicalizeDomain(hostname) {
    if (typeof hostname !== "string") {
      return null;
    }
    let host = hostname.trim().toLowerCase();
    if (host.endsWith(".")) {
      host = host.slice(0, -1);
    }
    if (!host || host.length > 253) {
      return null;
    }
    if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) {
      return null;
    }
    if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(host) || host.includes(":")) {
      return null;
    }
    return host;
  }

  function isYouTubeHost(hostname) {
    const h = canonicalizeDomain(hostname);
    return h === "www.youtube.com" || h === "youtube.com" || h === "m.youtube.com";
  }

  function sendMessage(msg) {
    return browser.runtime.sendMessage(msg);
  }

  globalThis.__UNSLOP__ = {
    EntityType,
    VoteAction,
    WarningLevel,
    MessageType,
    canonicalizeDomain,
    isYouTubeHost,
    sendMessage,
  };
})();
