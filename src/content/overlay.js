(() => {
  "use strict";

  const NS = globalThis.__UNSLOP__;
  const DOMAIN_HOST_ID = "unslop-domain-overlay-host";
  const elementOverlays = new Map(); // element -> { host, entityType, entityKey, level, prevPosition }
  const imageOverlays = new Map(); // imgEl -> { host, entityType, entityKey, hash, level, resizeObserver }
  let imageRafId = null;
  let windowListenersAttached = false;

  const HEADING_RED = "Community flagged as AI-generated";
  const HEADING_ORANGE = "Warning: channel may post AI-generated content";
  const SUBTEXT =
    "We don't have control over what people flag. If you think this is a false flag, press the unflag button.";

  function buildStyles(compact, isDomain, level) {
    const accent = level === NS.WarningLevel.ORANGE ? "#d97706" : "#dc2626";
    const accentBg =
      level === NS.WarningLevel.ORANGE
        ? "rgba(217, 119, 6, 0.14)"
        : "rgba(220, 38, 38, 0.14)";

    return `
      :host {
        all: initial;
        color-scheme: light dark;
        font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
      }
      .backdrop {
        box-sizing: border-box;
        width: 100%;
        height: 100%;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: ${compact ? "10px" : "24px"};
        background: ${isDomain ? "rgba(15, 15, 18, 0.96)" : "rgba(15, 15, 18, 0.91)"};
        backdrop-filter: blur(8px);
        color: #f4f4f5;
      }
      .card {
        box-sizing: border-box;
        width: 100%;
        max-width: ${compact ? "100%" : "460px"};
        background: #18181b;
        border: 1px solid ${accent};
        border-radius: ${compact ? "10px" : "14px"};
        padding: ${compact ? "12px" : "22px"};
        box-shadow: 0 14px 36px rgba(0, 0, 0, 0.45);
        display: flex;
        flex-direction: column;
        gap: ${compact ? "8px" : "12px"};
      }
      .badge {
        display: inline-flex;
        align-self: flex-start;
        align-items: center;
        gap: 6px;
        padding: 3px 9px;
        border-radius: 999px;
        font-size: 11px;
        font-weight: 700;
        letter-spacing: 0.04em;
        text-transform: uppercase;
        color: ${level === NS.WarningLevel.ORANGE ? "#fbbf24" : "#fca5a5"};
        background: ${accentBg};
        border: 1px solid ${accent};
      }
      .heading {
        margin: 0;
        font-size: ${compact ? "14px" : "19px"};
        line-height: 1.3;
        font-weight: 700;
        color: #fafafa;
      }
      .subtext {
        margin: 0;
        font-size: ${compact ? "12px" : "13.5px"};
        line-height: 1.45;
        color: #d4d4d8;
      }
      .meta {
        margin: 0;
        font-size: 11.5px;
        color: #a1a1aa;
        word-break: break-all;
      }
      .actions {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        margin-top: ${compact ? "2px" : "4px"};
      }
      button {
        font-family: inherit;
        font-size: ${compact ? "12px" : "13px"};
        font-weight: 600;
        border-radius: 8px;
        padding: ${compact ? "6px 10px" : "9px 14px"};
        cursor: pointer;
        border: 1px solid transparent;
        transition: opacity 0.15s ease;
      }
      button:hover {
        opacity: 0.92;
      }
      button:focus-visible {
        outline: 2px solid #f4f4f5;
        outline-offset: 2px;
      }
      .btn-unflag {
        background: ${accent};
        color: #ffffff;
      }
      .btn-reveal {
        background: #27272a;
        color: #e4e4e7;
        border-color: #3f3f46;
      }
      @media (prefers-reduced-motion: reduce) {
        button {
          transition: none;
        }
      }
    `;
  }

  function createOverlayContent({ level, entityType, entityKey, compact, isDomain, onUnflag, onRevealOnce }) {
    const style = document.createElement("style");
    style.textContent = buildStyles(compact, isDomain, level);

    const backdrop = document.createElement("div");
    backdrop.className = "backdrop";
    if (isDomain) {
      backdrop.setAttribute("role", "dialog");
      backdrop.setAttribute("aria-modal", "true");
    } else {
      backdrop.setAttribute("role", "region");
    }

    const card = document.createElement("div");
    card.className = "card";

    const badge = document.createElement("span");
    badge.className = "badge";
    badge.textContent = level === NS.WarningLevel.ORANGE ? "Unslop Warning" : "Unslop Flagged";

    const heading = document.createElement("h2");
    heading.className = "heading";
    heading.textContent = level === NS.WarningLevel.ORANGE ? HEADING_ORANGE : HEADING_RED;

    const subtext = document.createElement("p");
    subtext.className = "subtext";
    subtext.textContent = SUBTEXT;

    const meta = document.createElement("p");
    meta.className = "meta";
    meta.textContent = `${entityType}: ${entityKey}`;

    const actions = document.createElement("div");
    actions.className = "actions";

    const unflagBtn = document.createElement("button");
    unflagBtn.type = "button";
    unflagBtn.className = "btn-unflag";
    unflagBtn.textContent = "Unflag & Reveal";
    unflagBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (typeof onUnflag === "function") {
        onUnflag();
      }
    });

    const revealBtn = document.createElement("button");
    revealBtn.type = "button";
    revealBtn.className = "btn-reveal";
    revealBtn.textContent = "Show Once";
    revealBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (typeof onRevealOnce === "function") {
        onRevealOnce();
      }
    });

    actions.append(unflagBtn, revealBtn);
    card.append(badge, heading, subtext);
    if (!compact) {
      card.append(meta);
    }
    card.append(actions);
    backdrop.append(card);

    return { style, backdrop };
  }

  function removeDomainOverlay() {
    const existing = document.getElementById(DOMAIN_HOST_ID);
    if (existing) {
      existing.remove();
    }
  }

  function mountDomainOverlay({ level, entityType, entityKey, onUnflag, onRevealOnce }) {
    removeDomainOverlay();

    const host = document.createElement("div");
    host.id = DOMAIN_HOST_ID;
    host.dataset.entityType = entityType;
    host.dataset.entityKey = entityKey;
    host.style.cssText =
      "position:fixed;inset:0;width:100vw;height:100vh;z-index:2147483647;display:block;";

    const shadow = host.attachShadow({ mode: "closed" });
    const { style, backdrop } = createOverlayContent({
      level,
      entityType,
      entityKey,
      compact: false,
      isDomain: true,
      onUnflag,
      onRevealOnce,
    });
    shadow.append(style, backdrop);

    const mountTarget = document.documentElement || document.body;
    if (mountTarget) {
      mountTarget.appendChild(host);
    }
  }

  function removeElementOverlay(targetEl) {
    const record = elementOverlays.get(targetEl);
    if (!record) {
      return;
    }
    record.host.remove();
    if (record.prevPosition !== null) {
      targetEl.style.position = record.prevPosition;
    }
    elementOverlays.delete(targetEl);
  }

  function removeOverlaysForEntity(entityType, entityKey) {
    const domainHost = document.getElementById(DOMAIN_HOST_ID);
    if (
      domainHost &&
      domainHost.dataset.entityType === entityType &&
      domainHost.dataset.entityKey === entityKey
    ) {
      domainHost.remove();
    }

    for (const [targetEl, rec] of elementOverlays.entries()) {
      if (rec.entityType === entityType && rec.entityKey === entityKey) {
        removeElementOverlay(targetEl);
      }
    }

    for (const [imgEl, rec] of imageOverlays.entries()) {
      if (
        rec.entityType === entityType &&
        (rec.entityKey === entityKey || rec.hash === entityKey)
      ) {
        removeImageOverlay(imgEl);
      }
    }
  }

  function removeAllElementOverlays() {
    for (const targetEl of Array.from(elementOverlays.keys())) {
      removeElementOverlay(targetEl);
    }
  }

  function positionImageOverlay(imgEl, host) {
    if (!imgEl.isConnected) {
      removeImageOverlay(imgEl);
      return;
    }
    const rect = imgEl.getBoundingClientRect();
    if (rect.width < 150 || rect.height < 150) {
      host.style.display = "none";
      return;
    }
    host.style.display = "block";
    host.style.top = `${rect.top + window.scrollY}px`;
    host.style.left = `${rect.left + window.scrollX}px`;
    host.style.width = `${rect.width}px`;
    host.style.height = `${rect.height}px`;
  }

  function syncAllImagePositions() {
    imageRafId = null;
    for (const [imgEl, rec] of imageOverlays.entries()) {
      positionImageOverlay(imgEl, rec.host);
    }
  }

  function scheduleImageReposition() {
    if (imageRafId !== null || imageOverlays.size === 0) {
      return;
    }
    imageRafId = requestAnimationFrame(syncAllImagePositions);
  }

  function updateWindowListeners() {
    if (imageOverlays.size > 0 && !windowListenersAttached) {
      window.addEventListener("scroll", scheduleImageReposition, { passive: true, capture: true });
      window.addEventListener("resize", scheduleImageReposition, { passive: true });
      windowListenersAttached = true;
    } else if (imageOverlays.size === 0 && windowListenersAttached) {
      window.removeEventListener("scroll", scheduleImageReposition, true);
      window.removeEventListener("resize", scheduleImageReposition);
      windowListenersAttached = false;
      if (imageRafId !== null) {
        cancelAnimationFrame(imageRafId);
        imageRafId = null;
      }
    }
  }

  function removeImageOverlay(imgEl) {
    const rec = imageOverlays.get(imgEl);
    if (!rec) {
      return;
    }
    if (rec.resizeObserver) {
      rec.resizeObserver.disconnect();
    }
    rec.host.remove();
    imageOverlays.delete(imgEl);
    updateWindowListeners();
  }

  function mountImageOverlay(
    imgEl,
    { level, entityType, entityKey, hash = null, onUnflag, onRevealOnce }
  ) {
    if (!imgEl || !imgEl.isConnected) {
      return;
    }

    const existing = imageOverlays.get(imgEl);
    if (
      existing &&
      existing.entityType === entityType &&
      existing.entityKey === entityKey &&
      existing.level === level
    ) {
      positionImageOverlay(imgEl, existing.host);
      return;
    }
    if (existing) {
      removeImageOverlay(imgEl);
    }

    const rect = imgEl.getBoundingClientRect();
    const compact = rect.width < 360 || rect.height < 240;

    const host = document.createElement("div");
    host.style.cssText =
      "position:absolute;z-index:2147483635;display:block;pointer-events:auto;";

    const shadow = host.attachShadow({ mode: "closed" });
    const { style, backdrop } = createOverlayContent({
      level,
      entityType,
      entityKey,
      compact,
      isDomain: false,
      onUnflag,
      onRevealOnce,
    });
    shadow.append(style, backdrop);

    const mountRoot = document.documentElement || document.body;
    if (!mountRoot) {
      return;
    }
    mountRoot.appendChild(host);

    let resizeObserver = null;
    if (typeof ResizeObserver === "function") {
      resizeObserver = new ResizeObserver(() => {
        positionImageOverlay(imgEl, host);
      });
      resizeObserver.observe(imgEl);
    }

    imageOverlays.set(imgEl, {
      host,
      entityType,
      entityKey,
      hash,
      level,
      resizeObserver,
    });
    positionImageOverlay(imgEl, host);
    updateWindowListeners();
  }

  function mountElementOverlay(
    targetEl,
    { level, entityType, entityKey, compact = false, onUnflag, onRevealOnce }
  ) {
    if (!targetEl || !targetEl.isConnected) {
      return;
    }

    const existing = elementOverlays.get(targetEl);
    if (
      existing &&
      existing.entityType === entityType &&
      existing.entityKey === entityKey &&
      existing.level === level
    ) {
      return;
    }
    if (existing) {
      removeElementOverlay(targetEl);
    }

    // Pause native media gently if overlaying a video player container.
    const videoEl = targetEl.querySelector("video");
    if (videoEl && !videoEl.paused) {
      try {
        videoEl.pause();
      } catch {
        // Ignore playback pause restrictions.
      }
    }

    let prevPosition = null;
    const computedPos = getComputedStyle(targetEl).position;
    if (computedPos === "static") {
      prevPosition = targetEl.style.position;
      targetEl.style.position = "relative";
    }

    const host = document.createElement("div");
    host.style.cssText =
      "position:absolute;inset:0;width:100%;height:100%;z-index:2147483640;display:block;";

    const shadow = host.attachShadow({ mode: "closed" });
    const { style, backdrop } = createOverlayContent({
      level,
      entityType,
      entityKey,
      compact,
      isDomain: false,
      onUnflag,
      onRevealOnce,
    });
    shadow.append(style, backdrop);
    targetEl.appendChild(host);

    elementOverlays.set(targetEl, {
      host,
      entityType,
      entityKey,
      level,
      prevPosition,
    });
  }

  NS.overlay = {
    mountDomainOverlay,
    removeDomainOverlay,
    mountElementOverlay,
    removeElementOverlay,
    mountImageOverlay,
    removeImageOverlay,
    removeOverlaysForEntity,
    removeAllElementOverlays,
  };
})();
