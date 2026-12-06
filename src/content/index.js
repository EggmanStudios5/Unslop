(() => {
  "use strict";

  const NS = globalThis.__UNSLOP__;

  const revealedOnce = new Set(); // "type:key" dismissed via "Show Once" for this page session
  let ytScanTimer = null;
  let ytObserver = null;

  function makeKey(entityType, entityKey) {
    return `${entityType}:${entityKey}`;
  }

  function isRevealedOnce(entityType, entityKey) {
    return revealedOnce.has(makeKey(entityType, entityKey));
  }

  function markRevealedOnce(entityType, entityKey) {
    revealedOnce.add(makeKey(entityType, entityKey));
  }

  function submitUnflag(entityType, entityKey) {
    revealedOnce.add(makeKey(entityType, entityKey));
    NS.overlay.removeOverlaysForEntity(entityType, entityKey);
    NS.sendMessage({
      type: NS.MessageType.SUBMIT_VOTE,
      entityType,
      entityKey,
      action: NS.VoteAction.UNFLAG,
    }).catch(() => {});
  }

  function revealOnce(entityType, entityKey) {
    revealedOnce.add(makeKey(entityType, entityKey));
    NS.overlay.removeOverlaysForEntity(entityType, entityKey);
  }

  NS.isRevealedOnce = isRevealedOnce;
  NS.markRevealedOnce = markRevealedOnce;
  NS.submitUnflag = submitUnflag;
  NS.revealOnce = revealOnce;

  async function evaluateDomain() {
    const hostname = NS.canonicalizeDomain(location.hostname);
    if (!hostname) {
      return;
    }
    if (revealedOnce.has(makeKey(NS.EntityType.DOMAIN, hostname))) {
      return;
    }

    try {
      const res = await NS.sendMessage({
        type: NS.MessageType.CHECK_DOMAIN,
        hostname,
      });
      if (res?.matched) {
        NS.overlay.mountDomainOverlay({
          level: res.level,
          entityType: NS.EntityType.DOMAIN,
          entityKey: res.entityKey,
          onUnflag: () => submitUnflag(NS.EntityType.DOMAIN, res.entityKey),
          onRevealOnce: () => revealOnce(NS.EntityType.DOMAIN, res.entityKey),
        });
      } else {
        NS.overlay.removeDomainOverlay();
      }
    } catch {
      // Ignore background wake failures on navigation.
    }
  }

  async function evaluateYouTubePage() {
    if (!NS.isYouTubeHost(location.hostname)) {
      return;
    }

    const videoId = NS.youtube.extractVideoIdFromUrl(location.href);
    const channelId = NS.youtube.extractPageChannelId(document);

    if (videoId || channelId) {
      try {
        const res = await NS.sendMessage({
          type: NS.MessageType.CHECK_YOUTUBE,
          videoId,
          channelId,
        });
        const primary = res?.primary;
        const playerEl = NS.youtube.findPrimaryPlayerContainer(document);

        if (primary?.matched && playerEl) {
          if (!revealedOnce.has(makeKey(primary.entityType, primary.entityKey))) {
            NS.overlay.mountElementOverlay(playerEl, {
              level: primary.level,
              entityType: primary.entityType,
              entityKey: primary.entityKey,
              compact: false,
              onUnflag: () => submitUnflag(primary.entityType, primary.entityKey),
              onRevealOnce: () => revealOnce(primary.entityType, primary.entityKey),
            });
          }
        } else if (playerEl) {
          NS.overlay.removeElementOverlay(playerEl);
        }
      } catch {
        // Ignore transient navigation errors.
      }
    }

    const cards = NS.youtube.scanFeedCards(document);
    if (cards.length === 0) {
      return;
    }

    const videoIds = new Set();
    const channelIds = new Set();
    for (const c of cards) {
      if (c.videoId) {
        videoIds.add(c.videoId);
      }
      if (c.channelId) {
        channelIds.add(c.channelId);
      }
    }

    try {
      const batch = await NS.sendMessage({
        type: NS.MessageType.CHECK_YOUTUBE_BATCH,
        videos: Array.from(videoIds),
        channels: Array.from(channelIds),
      });

      for (const card of cards) {
        const vHit = card.videoId ? batch?.videos?.[card.videoId] : null;
        const cHit = card.channelId ? batch?.channels?.[card.channelId] : null;

        let chosen = null;
        if (vHit?.matched) {
          chosen = {
            entityType: NS.EntityType.YOUTUBE_VIDEO,
            entityKey: card.videoId,
            level: vHit.level,
          };
        } else if (cHit?.matched) {
          chosen = {
            entityType: NS.EntityType.YOUTUBE_CHANNEL,
            entityKey: card.channelId,
            level: cHit.level,
          };
        }

        if (chosen && !revealedOnce.has(makeKey(chosen.entityType, chosen.entityKey))) {
          NS.overlay.mountElementOverlay(card.el, {
            level: chosen.level,
            entityType: chosen.entityType,
            entityKey: chosen.entityKey,
            compact: true,
            onUnflag: () => submitUnflag(chosen.entityType, chosen.entityKey),
            onRevealOnce: () => revealOnce(chosen.entityType, chosen.entityKey),
          });
        } else {
          NS.overlay.removeElementOverlay(card.el);
        }
      }
    } catch {
      // Ignore transient errors during YouTube SPA navigation.
    }
  }

  function scheduleYouTubeScan() {
    if (ytScanTimer !== null) {
      clearTimeout(ytScanTimer);
    }
    ytScanTimer = setTimeout(() => {
      ytScanTimer = null;
      evaluateYouTubePage();
    }, 250);
  }

  function startYouTubeListeners() {
    if (!NS.isYouTubeHost(location.hostname)) {
      return;
    }
    window.addEventListener("yt-navigate-finish", scheduleYouTubeScan);
    window.addEventListener("popstate", scheduleYouTubeScan);

    const root = document.querySelector("ytd-app") || document.querySelector("#content") || document.body;
    if (root && !ytObserver) {
      // Scoped strictly to YouTube feed container; never observes/hashes generic DOM images.
      ytObserver = new MutationObserver((mutations) => {
        for (const m of mutations) {
          if (m.addedNodes.length > 0) {
            scheduleYouTubeScan();
            return;
          }
        }
      });
      ytObserver.observe(root, { childList: true, subtree: true });
    }
  }

  browser.runtime.onMessage.addListener((msg) => {
    if (msg?.type === NS.MessageType.GET_PAGE_CONTEXT) {
      const hostname = NS.canonicalizeDomain(location.hostname);
      const isYT = NS.isYouTubeHost(location.hostname);
      return Promise.resolve({
        hostname,
        isYouTube: isYT,
        videoId: isYT ? NS.youtube.extractVideoIdFromUrl(location.href) : null,
        channelId: isYT ? NS.youtube.extractPageChannelId(document) : null,
      });
    }

    if (msg?.type === NS.MessageType.STATE_UPDATED) {
      if (msg.action === NS.VoteAction.UNFLAG && msg.entityType && msg.entityKey) {
        revealedOnce.add(makeKey(msg.entityType, msg.entityKey));
        NS.overlay.removeOverlaysForEntity(msg.entityType, msg.entityKey);
      } else if (msg.action === NS.VoteAction.FLAG && msg.entityType && msg.entityKey) {
        revealedOnce.delete(makeKey(msg.entityType, msg.entityKey));
      }
      if (msg.entityType === NS.EntityType.IMAGE) {
        NS.imageWatcher?.invalidateCache();
        NS.imageWatcher?.recheckVisible();
      }
      evaluateDomain();
      if (NS.isYouTubeHost(location.hostname)) {
        evaluateYouTubePage();
      }
      return Promise.resolve({ ok: true });
    }

    return undefined;
  });

  evaluateDomain();
  NS.imageWatcher?.start();
  if (NS.isYouTubeHost(location.hostname)) {
    evaluateYouTubePage();
    startYouTubeListeners();
  }
})();
