import { getConfig } from "../config.js";
import { solveChallenge } from "../shared/pow_solver.js";
import { getOrCreateClientId } from "../shared/storage.js";
import {
  EntityType,
  VoteAction,
  canonicalizeEntity,
  isValidChannelId,
} from "../shared/types.js";

/**
 * Submits an explicit Flag or Unflag vote to the backend write API.
 * Never invoked during passive browsing.
 */
export async function submitVote({
  entityType,
  entityKey,
  action,
  channelId = null,
  captchaToken = null,
}) {
  if (action !== VoteAction.FLAG && action !== VoteAction.UNFLAG) {
    return { ok: false, status: 400, error: "invalid_action" };
  }

  let canonicalKey;
  try {
    canonicalKey = canonicalizeEntity(entityType, entityKey);
  } catch (err) {
    return {
      ok: false,
      status: 400,
      error: "invalid_entity",
      detail: err instanceof Error ? err.message : String(err),
    };
  }

  let metadata;
  if (entityType === EntityType.YOUTUBE_VIDEO && isValidChannelId(channelId)) {
    metadata = { channel_id: channelId.trim() };
  }

  try {
    const [cfg, clientId] = await Promise.all([getConfig(), getOrCreateClientId()]);
    const baseUrl = cfg.apiBaseUrl.replace(/\/+$/, "");

    const chResp = await fetch(`${baseUrl}/v1/challenge`, {
      method: "GET",
      cache: "no-store",
    });
    if (!chResp.ok) {
      return {
        ok: false,
        status: chResp.status,
        error: "challenge_failed",
      };
    }

    const challenge = await chResp.json();
    const solution = await solveChallenge({
      nonce: challenge.nonce,
      difficulty: challenge.difficulty,
      clientId,
      entityType,
      entityKey: canonicalKey,
      action,
    });

    const payload = {
      client_id: clientId,
      entity_type: entityType,
      entity_key: canonicalKey,
      action,
      pow: {
        nonce: challenge.nonce,
        difficulty: challenge.difficulty,
        expires_at: challenge.expires_at,
        signature: challenge.signature,
        solution,
      },
    };
    if (metadata) {
      payload.metadata = metadata;
    }
    if (captchaToken) {
      payload.captcha_token = captchaToken;
    }

    const voteResp = await fetch(`${baseUrl}/v1/votes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    let body = null;
    try {
      body = await voteResp.json();
    } catch {
      body = null;
    }

    if (voteResp.ok) {
      return { ok: true, status: voteResp.status };
    }

    return {
      ok: false,
      status: voteResp.status,
      error: body?.error ?? "vote_rejected",
      retryAfterSeconds: body?.retry_after_seconds ?? null,
      captcha: body?.captcha ?? null,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: "network_error",
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}
