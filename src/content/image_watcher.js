(() => {
  "use strict";

  const NS = globalThis.__UNSLOP__;

  const MIN_DIM = 150;
  const MAX_CONCURRENT = 2;
  const LOCAL_URL_CACHE_MAX = 500;

  const urlResultCache = new Map(); // normalizedUrl -> CHECK_IMAGE response
  const visibleImgs = new Set(); // currently intersecting <img> elements only
  const observedImgs = new WeakSet();
  const imgLastUrl = new WeakMap();
  const pendingLoadImgs = new WeakSet();

  const queue = [];
  const queuedImgs = new WeakSet();
  let activeCount = 0;
  let io = null;
  let started = false;

  function setBoundedCache(url, result) {
    if (urlResultCache.has(url)) {
      urlResultCache.delete(url);
    }
    urlResultCache.set(url, result);
    if (urlResultCache.size > LOCAL_URL_CACHE_MAX) {
      const oldest = urlResultCache.keys().next().value;
      urlResultCache.delete(oldest);
    }
  }

  function getImageHttpUrl(img) {
    const raw = img.currentSrc || img.src;
    if (!raw || typeof raw !== "string") {
      return null;
    }
    try {
      const parsed = new URL(raw, location.href);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return null;
      }
      return parsed.toString();
    } catch {
      return null;
    }
  }

  function isQualifyingImage(img) {
    if (!(img instanceof HTMLImageElement) || !img.isConnected) {
      return null;
    }
    const url = getImageHttpUrl(img);
    if (!url) {
      return null;
    }
    const rect = img.getBoundingClientRect();
    if (rect.width < MIN_DIM || rect.height < MIN_DIM) {
      return null;
    }
    if (!img.complete) {
      if (!pendingLoadImgs.has(img)) {
        pendingLoadImgs.add(img);
        img.addEventListener(
          "load",
          () => {
            pendingLoadImgs.delete(img);
            if (visibleImgs.has(img)) {
              processImage(img);
            }
          },
          { once: true }
        );
      }
      return null;
    }
    if (img.naturalWidth < MIN_DIM || img.naturalHeight < MIN_DIM) {
      return null;
    }
    return url;
  }

  function applyImageResult(img, url, res) {
    if (!img.isConnected || getImageHttpUrl(img) !== url) {
      return;
    }
    if (!res?.matched || !res.entityKey) {
      NS.overlay.removeImageOverlay(img);
      return;
    }
    if (
      NS.isRevealedOnce?.(NS.EntityType.IMAGE, res.entityKey) ||
      (res.hash && NS.isRevealedOnce?.(NS.EntityType.IMAGE, res.hash))
    ) {
      return;
    }

    NS.overlay.mountImageOverlay(img, {
      level: res.level || NS.WarningLevel.RED,
      entityType: NS.EntityType.IMAGE,
      entityKey: res.entityKey,
      hash: res.hash ?? null,
      onUnflag: () => {
        if (res.hash && res.hash !== res.entityKey) {
          NS.markRevealedOnce?.(NS.EntityType.IMAGE, res.hash);
        }
        NS.submitUnflag?.(NS.EntityType.IMAGE, res.entityKey);
      },
      onRevealOnce: () => {
        if (res.hash && res.hash !== res.entityKey) {
          NS.markRevealedOnce?.(NS.EntityType.IMAGE, res.hash);
        }
        NS.revealOnce?.(NS.EntityType.IMAGE, res.entityKey);
      },
    });
  }

  async function runQueue() {
    while (activeCount < MAX_CONCURRENT && queue.length > 0) {
      const item = queue.shift();
      queuedImgs.delete(item.img);

      if (!item.img.isConnected || getImageHttpUrl(item.img) !== item.url) {
        continue;
      }

      if (urlResultCache.has(item.url)) {
        applyImageResult(item.img, item.url, urlResultCache.get(item.url));
        continue;
      }

      activeCount++;
      NS.sendMessage({
        type: NS.MessageType.CHECK_IMAGE,
        imageUrl: item.url,
      })
        .then((res) => {
          const normalized = res ?? { matched: false, hash: null };
          setBoundedCache(item.url, normalized);
          applyImageResult(item.img, item.url, normalized);
        })
        .catch(() => {})
        .finally(() => {
          activeCount--;
          runQueue();
        });
    }
  }

  function processImage(img) {
    const url = isQualifyingImage(img);
    if (!url) {
      return;
    }

    imgLastUrl.set(img, url);

    if (urlResultCache.has(url)) {
      applyImageResult(img, url, urlResultCache.get(url));
      return;
    }

    if (!queuedImgs.has(img)) {
      queuedImgs.add(img);
      queue.push({ img, url });
      runQueue();
    }
  }

  function observeImg(img) {
    if (!(img instanceof HTMLImageElement) || !io) {
      return;
    }
    if (!observedImgs.has(img)) {
      observedImgs.add(img);
      io.observe(img);
    }
  }

  function onCaptureLoad(event) {
    const target = event.target;
    if (!(target instanceof HTMLImageElement)) {
      return;
    }
    observeImg(target);

    const url = getImageHttpUrl(target);
    if (!url) {
      return;
    }
    if (imgLastUrl.get(target) !== url) {
      const rect = target.getBoundingClientRect();
      const inViewport =
        rect.bottom >= -100 &&
        rect.top <= window.innerHeight + 100 &&
        rect.right >= 0 &&
        rect.left <= window.innerWidth;
      if (inViewport) {
        visibleImgs.add(target);
        processImage(target);
      }
    }
  }

  function start() {
    if (started || typeof IntersectionObserver !== "function") {
      return;
    }
    started = true;

    io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const img = entry.target;
          if (!img.isConnected) {
            visibleImgs.delete(img);
            continue;
          }
          if (entry.isIntersecting) {
            visibleImgs.add(img);
            processImage(img);
          } else {
            visibleImgs.delete(img);
          }
        }
      },
      {
        rootMargin: "100px 0px",
        threshold: 0.01,
      }
    );

    const initialImgs = document.querySelectorAll("img");
    for (const img of initialImgs) {
      observeImg(img);
    }

    // Discover dynamically inserted or src-updated <img> elements via capture-phase load
    // instead of a global MutationObserver.
    document.addEventListener("load", onCaptureLoad, true);
  }

  function invalidateCache() {
    urlResultCache.clear();
  }

  function recheckVisible() {
    for (const img of Array.from(visibleImgs)) {
      if (!img.isConnected) {
        visibleImgs.delete(img);
        continue;
      }
      processImage(img);
    }
  }

  NS.imageWatcher = {
    start,
    invalidateCache,
    recheckVisible,
  };
})();
