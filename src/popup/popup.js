import {
  EntityType,
  MessageType,
  VoteAction,
  WarningLevel,
  canonicalizeEntity,
} from "../shared/types.js";

const incognitoBadge = document.getElementById("incognito-badge");
const unsupportedNote = document.getElementById("unsupported-note");
const entityList = document.getElementById("entity-list");
const feedbackEl = document.getElementById("feedback");
const syncSummaryEl = document.getElementById("sync-summary");
const syncCountsEl = document.getElementById("sync-counts");
const syncBtn = document.getElementById("sync-btn");

let activeTab = null;

function setFeedback(text) {
  if (!text) {
    feedbackEl.textContent = "";
    feedbackEl.classList.add("hidden");
    return;
  }
  feedbackEl.textContent = text;
  feedbackEl.classList.remove("hidden");
}

function statusPillInfo(hit) {
  if (!hit?.matched) {
    return { text: "Not flagged", cls: "pill-clean" };
  }
  if (hit.level === WarningLevel.ORANGE) {
    return { text: "Warning (ORANGE)", cls: "pill-orange" };
  }
  return { text: hit.source === "local_flag" ? "Flagged locally" : "Flagged (RED)", cls: "pill-red" };
}

function createEntityRow({ label, entityType, entityKey, hit, channelId = null, onVoted }) {
  const row = document.createElement("div");
  row.className = "entity-row";

  const top = document.createElement("div");
  top.className = "entity-top";

  const labelEl = document.createElement("span");
  labelEl.className = "entity-label";
  labelEl.textContent = label;

  const pill = document.createElement("span");
  const info = statusPillInfo(hit);
  pill.className = `pill ${info.cls}`;
  pill.textContent = info.text;

  top.append(labelEl, pill);

  const keyEl = document.createElement("div");
  keyEl.className = "entity-key";
  keyEl.textContent = entityKey;

  const actions = document.createElement("div");
  actions.className = "entity-actions";

  const flagBtn = document.createElement("button");
  flagBtn.type = "button";
  flagBtn.className = "btn btn-flag";
  flagBtn.textContent = "Flag as AI";

  const unflagBtn = document.createElement("button");
  unflagBtn.type = "button";
  unflagBtn.className = "btn btn-unflag";
  unflagBtn.textContent = "Unflag";

  const submit = async (action) => {
    flagBtn.disabled = true;
    unflagBtn.disabled = true;
    setFeedback("Applying locally & solving PoW...");

    try {
      const res = await browser.runtime.sendMessage({
        type: MessageType.SUBMIT_VOTE,
        entityType,
        entityKey,
        action,
        channelId,
        tabId: activeTab?.id,
        isIncognito: Boolean(activeTab?.incognito),
      });

      if (res?.remoteResult?.ok) {
        setFeedback("Vote accepted by server.");
      } else if (res?.remoteResult?.error === "captcha_required") {
        setFeedback("Saved locally; rate limit reached (Turnstile required).");
      } else if (res?.remoteResult?.error === "rate_limited") {
        setFeedback("Saved locally; server rate limit reached.");
      } else {
        setFeedback("Saved locally (server offline or unreachable).");
      }
      await onVoted();
    } catch {
      setFeedback("Failed to submit vote.");
    } finally {
      flagBtn.disabled = false;
      unflagBtn.disabled = false;
    }
  };

  flagBtn.addEventListener("click", () => submit(VoteAction.FLAG));
  unflagBtn.addEventListener("click", () => submit(VoteAction.UNFLAG));

  actions.append(flagBtn, unflagBtn);
  row.append(top, keyEl, actions);
  return row;
}

async function getPageContext(tab) {
  if (typeof tab?.id === "number") {
    try {
      const ctx = await browser.tabs.sendMessage(tab.id, {
        type: MessageType.GET_PAGE_CONTEXT,
      });
      if (ctx?.hostname) {
        return ctx;
      }
    } catch {
      // Fallback to tab.url parsing below.
    }
  }

  if (tab?.url) {
    try {
      const u = new URL(tab.url);
      if (u.protocol === "http:" || u.protocol === "https:") {
        const hostname = canonicalizeEntity(EntityType.DOMAIN, u.hostname);
        return { hostname, isYouTube: false, videoId: null, channelId: null };
      }
    } catch {
      return null;
    }
  }
  return null;
}

async function renderEntities() {
  entityList.replaceChildren();
  const ctx = await getPageContext(activeTab);

  if (!ctx?.hostname) {
    unsupportedNote.classList.remove("hidden");
    return;
  }
  unsupportedNote.classList.add("hidden");

  const isIncognito = Boolean(activeTab?.incognito);

  const domainHit = await browser.runtime.sendMessage({
    type: MessageType.CHECK_DOMAIN,
    hostname: ctx.hostname,
    isIncognito,
  });

  entityList.appendChild(
    createEntityRow({
      label: "Domain",
      entityType: EntityType.DOMAIN,
      entityKey: ctx.hostname,
      hit: domainHit,
      onVoted: renderEntities,
    })
  );

  if (ctx.isYouTube && (ctx.videoId || ctx.channelId)) {
    const ytRes = await browser.runtime.sendMessage({
      type: MessageType.CHECK_YOUTUBE,
      videoId: ctx.videoId,
      channelId: ctx.channelId,
      isIncognito,
    });

    if (ctx.videoId) {
      entityList.appendChild(
        createEntityRow({
          label: "YouTube Video",
          entityType: EntityType.YOUTUBE_VIDEO,
          entityKey: ctx.videoId,
          hit: ytRes?.video,
          channelId: ctx.channelId,
          onVoted: renderEntities,
        })
      );
    }

    if (ctx.channelId) {
      entityList.appendChild(
        createEntityRow({
          label: "YouTube Channel",
          entityType: EntityType.YOUTUBE_CHANNEL,
          entityKey: ctx.channelId,
          hit: ytRes?.channel,
          onVoted: renderEntities,
        })
      );
    }
  }
}

function renderSyncStatus(status) {
  if (!status) {
    syncSummaryEl.textContent = "Snapshot: unavailable";
    syncCountsEl.textContent = "";
    return;
  }
  const snapLabel = status.snapshotId !== null ? `#${status.snapshotId}` : "none";
  const syncedLabel = status.lastSyncedAt
    ? new Date(status.lastSyncedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : "never";
  syncSummaryEl.textContent = `Snapshot: ${snapLabel} · Synced: ${syncedLabel}`;

  const c = status.counts ?? {};
  syncCountsEl.textContent =
    `${c.domains ?? 0} domains · ${c.youtubeVideos ?? 0} videos · ` +
    `${(c.channelsRed ?? 0) + (c.channelsOrange ?? 0)} channels`;
}

async function init() {
  const tabs = await browser.tabs.query({ active: true, currentWindow: true });
  activeTab = tabs[0] ?? null;

  if (activeTab?.incognito) {
    incognitoBadge.classList.remove("hidden");
  }

  await renderEntities();
  const status = await browser.runtime.sendMessage({ type: MessageType.GET_SYNC_STATUS });
  renderSyncStatus(status);
}

syncBtn.addEventListener("click", async () => {
  syncBtn.disabled = true;
  setFeedback("Syncing community snapshot...");
  try {
    const res = await browser.runtime.sendMessage({ type: MessageType.SYNC_NOW });
    renderSyncStatus(res?.status);
    if (res?.error) {
      setFeedback(`Sync failed: ${res.error}`);
    } else {
      setFeedback(res?.updated ? "Snapshot updated." : "Snapshot already up to date.");
      await renderEntities();
    }
  } catch {
    setFeedback("Sync failed.");
  } finally {
    syncBtn.disabled = false;
  }
});

init();
