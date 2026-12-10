# Verified CLIs, SDKs, Emulators & MCP Servers for Meta WhatsApp Cloud API

## 1. MCP Servers

| Name / Package | Runtime | Transport / Install | Capabilities |
| --- | --- | --- | --- |
| **Meta WhatsApp Business Tools** (Official, Beta) | Remote Hosted (Meta) | Streamable HTTP: `https://mcp.facebook.com/whatsapp_business_tools` (OAuth via Facebook Login for Business) | Official Meta developer MCP (`business_management`, `whatsapp_business_management`, `whatsapp_business_messaging`): account/WABA discovery (`whatsapp_biz_businesses`, `whatsapp_biz_accounts`), phone onboarding & OTP verification (`whatsapp_biz_add_phone_number`), template CRUD & approval tracking (`whatsapp_biz_create_template`, `whatsapp_biz_list_templates`), webhook URL/subscription setup, ToS/billing prerequisite checks, and test sends. Requires Meta Business `MANAGE` admin + WhatsApp-enabled Meta App + accepted Cloud API ToS. |
| `@codespar/mcp-whatsapp-cloud` (`0.2.2`) | Node.js / TS | `npx -y @codespar/mcp-whatsapp-cloud` | 22 tools directly over Meta Cloud API: `send_template_message`, `create_template`, `list_templates`, `list_phone_numbers`, `request_verification_code`, `verify_code`, `upload_media`, `send_interactive_message`, etc. Env: `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_BUSINESS_ACCOUNT_ID`, `WHATSAPP_GRAPH_VERSION`. |
| `froggy1014/meta-cloud-api-mcp` | Node.js / TS | GitHub clone + `meta-cloud-api` | Full Meta Cloud API MCP wrapper covering flows, templates, and phone registration; testable via `npx @modelcontextprotocol/inspector`. |
| `spirit122/whatsapp-mcp-server` | Cloudflare Workers TS | GitHub / Wrangler | 35+ tools with Cloudflare D1/KV state and webhook support. |
| `delltrak/wamcp` | TypeScript / Docker | GitHub | Dual-channel MCP (Meta Cloud API + BullMQ queue). |

## 2. CLIs & Local Emulators

| Tool | Language / Install | Purpose |
| --- | --- | --- |
| `@whatsapp-cloudapi/cli` (`5.0.1`) | `npx @whatsapp-cloudapi/cli` (`wa-emulator`) | Local WhatsApp Cloud API & webhook emulator to test OTPs and webhooks offline without Meta billing or verified numbers. |
| `hectorvent/paloma` | Rust binary (GitHub) | Terminal CLI for sending templates/messages, YAML config, and OS keyring token storage. |
| `htlin222/wacli` | Python CLI (GitHub) | Direct Meta Cloud API CLI for scripting & agent terminal workflows. |
| `cloudflared` / `ngrok` | Binary / CLI | Exposes local Astro dev server (`localhost:4321`) over HTTPS so Meta can deliver real webhook `GET`/`POST` events during testing. |

## 3. TypeScript SDKs & Libraries (Post-Deprecation of Meta's Official SDK)

Meta archived its official `whatsapp` npm package. Recommended options:
- **Zero-dependency native `fetch`** (preferred for Astro / Vercel Serverless Functions — smallest cold start and zero supply-chain bloat).
- `whatsapp-api-js` (`6.4.0`, dependency-less TS wrapper).
- `meta-cloud-api` (`3.14.0`, full OpenAPI-tracked TS SDK).
- `@whatsapp-cloudapi/client` (`5.0.1`, pairs cleanly with `wa-emulator`).
- `standardwebhooks` (`1.4.2`, verifies Supabase `SEND_SMS` HTTP hook signatures).
