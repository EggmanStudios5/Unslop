(() => {
  "use strict";

  const NS = globalThis.__UNSLOP__;

  const YT_VIDEO_RE = /^[A-Za-z0-9_-]{11}$/;
  const YT_CHANNEL_RE = /^UC[A-Za-z0-9_-]{22}$/;

  const CARD_SELECTORS = [
    "ytd-rich-item-renderer",
    "ytd-video-renderer",
    "ytd-compact-video-renderer",
    "ytd-grid-video-renderer",
    "ytd-reel-item-renderer",
    "ytm-video-with-context-renderer",
  ].join(",");

  function extractVideoIdFromUrl(rawUrl) {
    if (!rawUrl) {
      return null;
    }
    let url;
    try {
      url = new URL(rawUrl, location.origin);
    } catch {
      return null;
    }

    const vParam = url.searchParams.get("v");
    if (vParam && YT_VIDEO_RE.test(vParam)) {
      return vParam;
    }

    const parts = url.pathname.split("/").filter(Boolean);
    if (parts.length >= 2 && (parts[0] === "shorts" || parts[0] === "live" || parts[0] === "embed")) {
      if (YT_VIDEO_RE.test(parts[1])) {
        return parts[1];
      }
    }
    return null;
  }

  function extractChannelIdFromHref(rawHref) {
    if (!rawHref) {
      return null;
    }
    const match = rawHref.match(/\/channel\/(UC[A-Za-z0-9_-]{22})/);
    return match && YT_CHANNEL_RE.test(match[1]) ? match[1] : null;
  }

  function extractPageChannelId(doc = document) {
    const pathMatch = location.pathname.match(/\/channel\/(UC[A-Za-z0-9_-]{22})/);
    if (pathMatch) {
      return pathMatch[1];
    }

    const metaChannel = doc.querySelector('meta[itemprop="channelId"]');
    const metaVal = metaChannel?.getAttribute("content")?.trim();
    if (metaVal && YT_CHANNEL_RE.test(metaVal)) {
      return metaVal;
    }

    const linkUrl = doc.querySelector('link[itemprop="url"]');
    const linkCid = extractChannelIdFromHref(linkUrl?.getAttribute("href"));
    if (linkCid) {
      return linkCid;
    }

    const ownerSelectors = [
      "ytd-video-owner-renderer a[href*='/channel/UC']",
      "#owner a[href*='/channel/UC']",
      "ytd-channel-name a[href*='/channel/UC']",
      "#channel-header a[href*='/channel/UC']",
    ];
    for (const sel of ownerSelectors) {
      const el = doc.querySelector(sel);
      const cid = extractChannelIdFromHref(el?.getAttribute("href"));
      if (cid) {
        return cid;
      }
    }

    return null;
  }

  function findPrimaryPlayerContainer(doc = document) {
    return (
      doc.querySelector("#movie_player") ||
      doc.querySelector("ytd-player #container") ||
      doc.querySelector("ytd-reel-video-renderer[is-active] #player-container") ||
      null
    );
  }

  function scanFeedCards(root = document) {
    const cards = [];
    const nodes = root.querySelectorAll(CARD_SELECTORS);
    for (const el of nodes) {
      const videoAnchor = el.querySelector(
        "a#thumbnail[href], a#video-title-link[href], a#video-title[href], a[href*='/watch?v='], a[href*='/shorts/']"
      );
      const videoId = extractVideoIdFromUrl(videoAnchor?.getAttribute("href"));

      const channelAnchor = el.querySelector("a[href*='/channel/UC']");
      const channelId = extractChannelIdFromHref(channelAnchor?.getAttribute("href"));

      if (videoId || channelId) {
        cards.push({ el, videoId, channelId });
      }
    }
    return cards;
  }

  NS.youtube = {
    extractVideoIdFromUrl,
    extractChannelIdFromHref,
    extractPageChannelId,
    findPrimaryPlayerContainer,
    scanFeedCards,
  };
})();
