---
name: meta-whatsapp-cloud-api
description: "Trigger: whatsapp cloud api, meta graph api, whatsapp webhook, template otp, waba. Integrate direct Meta WhatsApp Cloud API without BSPs."
license: Apache-2.0
metadata:
  author: "enderor"
  version: "1.1"
---

## Activation Contract

Load this skill whenever designing, configuring, or debugging a direct Meta WhatsApp Cloud API integration (messages, authentication templates, advanced webhooks, WhatsApp Flows, media ingestion, WABA onboarding, or tooling).

## Hard Rules

- Never use Meta's archived `whatsapp` npm package or unofficial web-session scrapers (Baileys/Puppeteer ban risk); use native `fetch` against Graph API, `whatsapp-api-js`, or `meta-cloud-api`.
- Never ship 24h temporary developer tokens in production; require a Meta Business System User permanent token (`WHATSAPP_ACCESS_TOKEN`) with `whatsapp_business_messaging` and `whatsapp_business_management`.
- Verify every webhook `POST` with `X-Hub-Signature-256` (`HMAC-SHA256` over raw body bytes using `META_APP_SECRET` and `crypto.timingSafeEqual`) before parsing JSON, and return HTTP `200` fast with `(wamid, event_type)` idempotency.
- Use pre-approved `authentication` templates (`otp_type: "copy_code"` or `"one_tap"`) for OTPs outside the 24h service window; never include promotional copy or URLs in authentication templates.
- Normalize Mexican mobile numbers (`+52` vs legacy `521` in `wa_id` / `from`) before DB lookup or authorization, and verify downloaded media `sha256` + byte limits before storage upload.

## Decision Gates

| Need | Choice | Notes |
| --- | --- | --- |
| Local dev without Meta account | `@whatsapp-cloudapi/cli` (`wa-emulator`) | Emulates Cloud API + webhooks locally |
| Server-to-server HTTP client | Native `fetch` or `whatsapp-api-js` | Zero-bloat Graph API `v27.0` POST calls |
| Full typed SDK + webhook adapters | `meta-cloud-api` | Maintained TypeScript OpenAPI alternative |
| AI agent WABA & template ops | Meta WhatsApp Business Tools (Official MCP) or `@codespar/mcp-whatsapp-cloud` | Official OAuth onboarding/templates/webhooks (`https://mcp.facebook.com/whatsapp_business_tools`) or 22 stdio Cloud API tools |
| Terminal CLI & keyring tokens | `hectorvent/paloma` or `htlin222/wacli` | Scriptable template/message testing |
| Interactive field/client replies | `button_reply` / `list_reply` / `nfm_reply` | 1-tap approvals & WhatsApp Flows |

## Execution Steps

1. Review onboarding prerequisites and MX (`+52` / `521`) rules in `references/onboarding-and-pricing.md`.
2. Select local emulator, CLI, or MCP tooling from `references/cli-and-mcp-catalog.md`.
3. Provision or validate authentication/utility templates using `assets/auth-template.json`.
4. Implement outbound dispatch (`assets/cloud-api-client.ts`) and full idempotent webhook routing (`references/advanced-webhooks.md`, `assets/webhook-router.ts`) covering `statuses`, `interactive`/`nfm_reply`, `media` download + SHA-256 check, `markAsReadWithTyping`, and `message_template_status_update`.
5. Validate fail-closed production behavior when `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, or `META_APP_SECRET` are missing.

## Output Contract

Return:
- Selected Graph API version, template name/category, webhook subscriptions, and phone normalization strategy.
- Required environment variables (`WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_BUSINESS_ACCOUNT_ID`, `META_APP_SECRET`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`).
- Verification status for webhook signature checks, `wamid` idempotency, and sandbox/emulator tests.

## References

- `references/onboarding-and-pricing.md` — Meta Business setup, System Users, MX `+52`/`521` rules, and per-message pricing.
- `references/advanced-webhooks.md` — Idempotent `wamid` routing, `statuses` telemetry & `131047` fallback, `nfm_reply` Flows, media SHA-256 pipeline, and template status alerts.
- `references/cli-and-mcp-catalog.md` — Verified MCP servers, CLIs, emulators, and tunnel tools.
- `assets/cloud-api-client.ts` — Zero-dependency Graph API client, raw-body `X-Hub-Signature-256` verifier, and MX normalizer.
- `assets/webhook-router.ts` — Idempotent Meta Cloud API `GET`/`POST` webhook router, typing/read helper, and media downloader.
- `assets/auth-template.json` — Meta Authentication template creation and OTP dispatch payloads.
