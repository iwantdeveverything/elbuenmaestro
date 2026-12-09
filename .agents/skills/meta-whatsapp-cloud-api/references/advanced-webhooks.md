# Advanced Meta WhatsApp Cloud API Webhooks (`v27.0`)

## 1. Webhook Security & Fast-Ack Contract

- **Handshake (`GET`)**: Validate `hub.mode === 'subscribe'` and compare `hub.verify_token` against `WHATSAPP_WEBHOOK_VERIFY_TOKEN` using `crypto.timingSafeEqual`; return raw `hub.challenge` with HTTP `200` `text/plain`.
- **Signature (`POST`)**: Read raw request bytes (`await request.text()`) BEFORE `JSON.parse`. Validate `X-Hub-Signature-256` (`sha256=<hex>`) with `HMAC-SHA256` using `META_APP_SECRET` and `crypto.timingSafeEqual`.
- **Fast-Ack + Idempotency**: Meta retries failed or slow webhooks with exponential backoff for up to 7 days. Deduplicate every event by `(wamid, event_type)` in an append-only DB ledger (`whatsapp_webhook_events`) and return HTTP `200` quickly.

## 2. Subscribed Webhook Fields

| Field | Purpose | Business Action |
| --- | --- | --- |
| `messages` | Inbound text, media, `interactive`, `nfm_reply`, plus outbound `statuses` | Route field replies, ingest photos, track delivery |
| `message_template_status_update` | `APPROVED`, `REJECTED`, `PAUSED`, `REINSTATED` | Auto-toggle active templates & alert admin on pause/rejection |
| `account_alerts` | Rate/quality/billing alerts | Surface WABA health warning in admin cockpit |

## 3. Outbound Delivery Observability (`value.statuses`)

Track every outbound `wamid` through `sent -> delivered -> read -> failed`:
- Store `status`, `timestamp`, `pricing.category` (`authentication`, `utility`, `service`, `marketing`), and `pricing.pricing_model` (`PMP`).
- Note: `delivered` may be skipped when a user opens the notification immediately, jumping straight to `read`.
- On `status === 'failed'`, inspect `errors[0].code`:
  - `131047` (outside 24h customer-service window): automatically fall back to an approved `utility` template instead of free-form text.
  - `131026` (recipient unreachable / not on WhatsApp): flag contact for SMS/email fallback.

## 4. Interactive Actions & WhatsApp Flows (`interactive`)

- **`button_reply` / `list_reply`**: Bind structured payload IDs (e.g. `OBRA_ACCEPT:<ticketId>`, `HITO_APPROVE:<milestoneId>`) so masters and clients trigger authenticated state transitions in 1 tap.
- **`nfm_reply` (WhatsApp Flows)**: Parse `JSON.parse(message.interactive.nfm_reply.response_json)` for structured native forms (site visit checklists, material lists, post-work CSAT) inside WhatsApp.
- Always derive actor authorization from normalized `message.from` (`521` -> `52`) matched against verified `maestros` / `tickets` records, never trusting payload text alone.

## 5. Media Evidence Pipeline (`image` / `document`) + Read/Typing UX

1. On inbound message, immediately acknowledge receipt (`status: "read"` + `typing_indicator: { type: "text" }`, auto-clears after reply or 25s).
2. Read `message.image.id` and `message.image.sha256`.
3. `GET https://graph.facebook.com/v27.0/{mediaId}` with `Authorization: Bearer {WHATSAPP_ACCESS_TOKEN}` to obtain temporary `url`, `mime_type`, and `file_size`.
4. Fetch binary from `url` with the same `Bearer` header, verify `file_size <= MAX_BYTES`, validate `sha256` digest and magic bytes, then upload to private/controlled object storage (e.g. Supabase Storage `obras-evidencias`).
