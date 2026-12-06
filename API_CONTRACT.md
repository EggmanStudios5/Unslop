# Unslop API & Snapshot Contract

**Contract-Version:** `1.0`

This document defines the HTTP write API, entity canonicalization rules, perceptual hash algorithm, and static snapshot file formats shared between the Unslop browser extension and the Unslop backend. No code is shared between repositories; all integration strictly adheres to this contract.

---

## 1. Architecture & Privacy Guarantees

1. **Read/Write Split:**
   - **Reads (normal browsing):** Extensions make **zero live API requests** during passive browsing. Clients periodically fetch static, CDN-hosted snapshot files and perform all lookups locally in memory.
   - **Writes (user Flag/Unflag):** Extensions send requests to the write API only when the user explicitly clicks **Flag** or **Unflag**.
2. **No PII or Browsing History:**
   - Raw visited URLs, page titles, browsing history, and raw media bytes/URLs are **never** transmitted to the backend.
   - The backend hashes `client_id` with a server-side secret pepper (`HMAC-SHA256`) before persistence and never stores raw IP addresses.
   - Rate-limit counters use an in-memory, 24-hour rotating salted HMAC of the client IP.
3. **Opaque Trust Scoring:**
   - The backend maintains internal anti-abuse weights per hashed `client_id` and never exposes trust scores, vote weights, or moderation state in API responses.

---

## 2. Entity Types & Canonicalization

| `entity_type` | Description | Canonical Format & Validation |
| :--- | :--- | :--- |
| `domain` | Exact hostname | Lowercase ASCII/punycode FQDN without scheme, port, path, or trailing dot. Max 253 chars. Must contain at least one dot; rejects IP addresses, `localhost`, `.localhost`, `.local`. Regex: `^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$` |
| `youtube_video` | YouTube video ID | Exact 11-character ID. Regex: `^[A-Za-z0-9_-]{11}$` |
| `youtube_channel` | Canonical YouTube channel ID | Exact 24-character `UC...` ID. Regex: `^UC[A-Za-z0-9_-]{22}$` |
| `image` | 64-bit perceptual hash (`phash-dct32-v1`) | 16-character lowercase hex string. Regex: `^[0-9a-f]{16}$`. Rejects degenerate all-zero (`0000000000000000`) and all-one (`ffffffffffffffff`) hashes. |

### Optional Metadata
- `metadata.channel_id`: Optional `UC...` channel ID (`^UC[A-Za-z0-9_-]{22}$`), accepted **only** when `entity_type == "youtube_video"`. Must be omitted or `null` for all other entity types.

---

## 3. Perceptual Hash Specification (`phash-dct32-v1`)

1. Decode the image and draw it onto a `32×32` canvas with smoothing enabled.
2. Convert each RGBA pixel to BT.601 grayscale luminance:
   $$Y = 0.299 R + 0.587 G + 0.114 B$$
3. Compute the separable 2D Discrete Cosine Transform (DCT-II) of the `32×32` luminance matrix.
4. Extract the `8×8` low-frequency AC submatrix for frequencies $u \in [1..8], v \in [1..8]$ (excluding the DC term at $0,0$), yielding 64 coefficients.
5. Compute the median $M$ of those 64 coefficients (average of the 32nd and 33rd sorted values).
6. Pack 64 bits row-major (MSB first): bit = `1` if coefficient $> M$, else `0`.
7. Format as 16 lowercase hexadecimal digits for JSON APIs or an 8-byte big-endian `uint64` in binary snapshots.
8. Client-side matching uses Hamming distance $\le 5$ bits.

---

## 4. Write HTTP API (`/v1`)

### `GET /v1/health`
Health check endpoint.

**Response `200 OK`:**
```json
{
  "status": "ok",
  "contract_version": "1.0"
}
```

---

### `GET /v1/challenge`
Issues a stateless Proof-of-Work challenge. Performs zero database writes.

**Response `200 OK`:**
```json
{
  "nonce": "9f86d081884c7d659a2feaa0c55ad015",
  "difficulty": 18,
  "expires_at": 1796558700,
  "signature": "base64url-hmac-sha256"
}
```

- `difficulty`: Required number of leading zero bits in the SHA-256 digest.
- `expires_at`: Unix timestamp (seconds) after which the challenge is invalid.
- **Client PoW computation:** Find an arbitrary ASCII string `solution` (e.g., decimal counter `"0"`, `"1"`, ...) such that:
  ```text
  digest = SHA-256(nonce + ":" + client_id + ":" + entity_type + ":" + entity_key + ":" + action + ":" + solution)
  leadingZeroBits(digest) >= difficulty
  ```
  where `client_id` is lowercase UUID and `entity_key` is already canonicalized.

---

### `POST /v1/votes`
Submits a user flag or unflag vote. Maximum request body size: `4096` bytes. Unknown JSON fields are rejected.

**Request Body:**
```json
{
  "client_id": "550e8400-e29b-41d4-a716-446655440000",
  "entity_type": "youtube_video",
  "entity_key": "dQw4w9WgXcQ",
  "action": "flag",
  "metadata": {
    "channel_id": "UCuAXFkgsw1L7xaCfnd5JJOw"
  },
  "pow": {
    "nonce": "9f86d081884c7d659a2feaa0c55ad015",
    "difficulty": 18,
    "expires_at": 1796558700,
    "signature": "base64url-hmac-sha256",
    "solution": "194827"
  },
  "captcha_token": null
}
```

- `action`: `"flag"` or `"unflag"`.
- `metadata`: Optional; `channel_id` is only valid when `entity_type` is `"youtube_video"`.
- `captcha_token`: Optional string; required only after receiving a `429 captcha_required` response.

**Responses:**
- **`202 Accepted`** — Vote validated and queued for persistence:
  ```json
  { "status": "accepted" }
  ```
- **`400 Bad Request`** — Malformed JSON, unknown field, invalid UUID, or invalid entity/metadata:
  ```json
  { "error": "invalid_payload", "detail": "human-readable reason" }
  ```
- **`403 Forbidden`** — PoW verification failed:
  ```json
  { "error": "invalid_pow" }
  ```
  Possible `error` codes: `"invalid_pow"`, `"expired_pow"`, `"replayed_pow"`.
- **`429 Too Many Requests`** — Rate limit exceeded (includes `Retry-After` header):
  - When Turnstile escalation is triggered:
    ```json
    {
      "error": "captcha_required",
      "retry_after_seconds": 60,
      "captcha": {
        "provider": "turnstile",
        "site_key": "0x..."
      }
    }
    ```
  - Hard rate limit (or Turnstile not configured):
    ```json
    { "error": "rate_limited", "retry_after_seconds": 60 }
    ```
- **`503 Service Unavailable`** — Write queue saturated (includes `Retry-After: 5` header):
  ```json
  { "error": "queue_full", "retry_after_seconds": 5 }
  ```

---

## 5. Moderation & Channel Escalation Rules (Informative)

- **Pending threshold:** Entities remain pending until effective weighted flags `>= 5.0`.
- **Auto-unflag ratio:** Globally active entities are demoted when `effective_unflags >= 0.5 * effective_flags`.
- **Seeded imports:** Seeded entries start at `10.0` flags : `0.0` unflags.
- **YouTube channels:**
  - `ORANGE`: 1–2 `RED` (`ACTIVE`) videos attributed to the channel by weighted consensus.
  - `RED`: 3+ `RED` (`ACTIVE`) videos attributed to the channel, **or** the channel itself is directly `ACTIVE`.
  - Video-derived `ORANGE`/`RED` clears automatically when underlying videos are demoted; direct channel flags are demoted independently via channel unflags.

---

## 6. Static Snapshot Format

Snapshot artifacts live under a static base URL/directory:

### `manifest.json`
```json
{
  "schema_version": 1,
  "snapshot_id": 42,
  "generated_at": "2026-12-06T12:00:00Z",
  "hash_algorithm": "phash-dct32-v1",
  "files": {
    "entities": {
      "path": "v1/entities-9f86d081884c.json.gz",
      "sha256": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
      "size_bytes": 14820,
      "counts": {
        "domains": 412,
        "youtube_videos": 1205,
        "youtube_channels_red": 89,
        "youtube_channels_orange": 214
      }
    },
    "images": {
      "path": "v1/images-4b227777d4dd.bin.gz",
      "sha256": "4b227777d4dd1fc61c6f884f48641d02b4d121d3fd328cb08b5531fcacdabf8a",
      "size_bytes": 41024,
      "count": 6400
    }
  },
  "kanon": {
    "enabled": false,
    "video_prefix_template": null,
    "image_bucket_template": null
  }
}
```
- `sha256` is computed over the **gzip-compressed bytes** of each referenced file.
- `kanon` reserves future CDN-backed k-anonymity lookup templates (e.g., 4-char SHA-256 prefixes for video IDs and four 16-bit chunk buckets for image hashes).

### `v1/entities-<12hex>.json.gz`
Gzip-compressed UTF-8 JSON with sorted, deduplicated arrays:
```json
{
  "schema_version": 1,
  "snapshot_id": 42,
  "generated_at": "2026-12-06T12:00:00Z",
  "domains": ["ai-content-farm.example"],
  "youtube_videos": ["dQw4w9WgXcQ"],
  "youtube_channels": {
    "red": ["UCxxxxxxxxxxxxxxxxxxxxxx"],
    "orange": ["UCyyyyyyyyyyyyyyyyyyyyyy"]
  }
}
```

### `v1/images-<12hex>.bin.gz`
Gzip-compressed binary file with a 12-byte big-endian header followed by sorted, deduplicated 64-bit hashes:

| Offset | Size | Type | Value / Description |
| :--- | :--- | :--- | :--- |
| `0` | 4 bytes | ASCII | Magic `USLP` (`0x55 0x53 0x4C 0x50`) |
| `4` | 1 byte | `uint8` | Format version (`1`) |
| `5` | 1 byte | `uint8` | Hash algorithm ID (`1` = `phash-dct32-v1`) |
| `6` | 2 bytes | `uint16` BE | Reserved flags (`0x0000`) |
| `8` | 4 bytes | `uint32` BE | `count` (number of hashes) |
| `12` | `count * 8` bytes | `uint64` BE[] | Sorted, deduplicated 64-bit hashes |
