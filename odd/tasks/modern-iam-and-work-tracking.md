Objective: Replace legacy 4-digit Maestro PINs, shared ADMIN_PASSWORD, phoneLast4 client gates, and linear manual work tracking with industry-standard Unified IAM (Supabase Auth + direct Meta WhatsApp Cloud API OTP + SEND_SMS Hook), advanced idempotent WhatsApp webhooks, weighted milestones (hitos), change orders (órdenes de cambio), and an immutable hash-chained audit log (`ticket_events`).
Branch: feat/modern-iam-and-work-tracking | Delivery strategy: pending (work-unit commits on feat/modern-iam-and-work-tracking, independent verifier at closure) | Test runner: pnpm test (`node --experimental-strip-types --test`)

## Specs

- **S1**: "seguimos teniendo ese sistema de pines para darle seguimiento a las obras y todo eso, se me sigue haciendo muy basico, vamos a apegarnos a estandares de la industria y elevemos la logica a algo digno y modderno para la naturaleza de este proyecto" + "por whatsapp" + "quiero hacerlo directo con meta whatsapp cloud api"
  - Scope: Unified IAM across `admin`, `maestro`, and `cliente` backed by `Supabase Auth + public.profiles`, replacing 4-digit Maestro PINs (`getMaestroByPin` $O(N)$ scrypt scan), `phoneLast4` client gate, and primary shared `ADMIN_PASSWORD` login with Turnstile + rate-limited WhatsApp OTP (`/api/auth/whatsapp/request-otp`, `/api/auth/whatsapp/verify-otp`) and Supabase `SEND_SMS` HTTP hook (`/api/auth/hooks/send-sms`) over direct Meta WhatsApp Cloud API (`v27.0`), with Mexico `+52` / `521` normalization.
  - Checks: `pnpm test && pnpm run typecheck && pnpm run build`

- **S2**: "hablando de webhooks, agrega en todo esto el maximo provecho posible y mas avanzado de esos webhooks para aprovechar todas sus bondades de manera profesional"
  - Scope: Production Meta WhatsApp Cloud API webhook receiver (`/api/webhooks/whatsapp`) with `GET` constant-time handshake, `POST` raw-body `X-Hub-Signature-256` verification, `(wamid, event_type)` idempotency ledger (`whatsapp_webhook_events`), `statuses` telemetry (`sent`/`delivered`/`read`/`failed` + `131047` utility template fallback + PMP cost tracking), inbound `image`/`document` SHA-256 verified media ingestion into `obras-evidencias`, `interactive` (`button_reply`, `list_reply`, `nfm_reply` WhatsApp Flows) 1-tap actions, `markAsReadWithTyping`, and `message_template_status_update` governance.
  - Checks: `pnpm test && pnpm run typecheck`

- **S3**: "elevemos la logica a algo digno y modderno para la naturaleza de este proyecto"
  - Scope: Construction Field Service domain model & UI upgrades: weighted `ticket_hitos` (auto-computing `tickets.porcentaje_avance` from approved/completed milestones), `ticket_cambios` (change orders with dual digital signatures + SHA-256 agreement seal), immutable hash-chained `ticket_events` audit ledger, and upgraded `/maestro`, `/ticket/[codigo]`, and `/admin` portals with dual-theme soft-skeuomorphic UI and neutral Spanish copy (`ZERO_VOSEO_MATCHES`).
  - Checks: `pnpm test && pnpm run typecheck && pnpm run build && bash /home/enderor/.gemini/antigravity-cli/skills/appsec-web-api/scripts/audit-security.sh .`

## Tasks

- [x] **T1** (S1, S2) | route: inline (WhatsApp Cloud API client, MX `+52`/`521` normalizer, Standard Webhooks + `X-Hub-Signature-256` verifiers, advanced webhook router, unit tests) | status: done | commit: `0588f26` | evidence: `pnpm test` (42/42 GREEN), `pnpm run typecheck` (0 errors)
- [x] **T2** (S1, S2, S3) | route: inline (Postgres migration `20261209030838_modern_iam_and_tracking.sql` + `schema.sql` + `.env.example` + strict RLS policies) | status: done | commit: `f0f229d` | Risk: item 1 (database schema)
- [x] **T3** (S3) | route: inline (Domain types, weighted hitos + change orders + hash-chained `ticket_events` state machine, Supabase & LocalFallback repositories, tests) | status: done | commit: `e7f874e` | evidence: `pnpm test` (44/44 GREEN), `pnpm run typecheck` (0 errors)
- [x] **T4** (S1, S2) | route: inline (Unified IAM session resolution, `/api/auth/whatsapp/*`, `/api/auth/hooks/send-sms`, `/api/webhooks/whatsapp`, `/api/tickets/action` RBAC upgrade & tests) | status: done | commit: `14e6d0c` | evidence: `pnpm test` (44/44 GREEN), `pnpm run typecheck` (0 errors) | Risk: item 2 (security: auth, OTP, webhook signatures)
- [x] **T5** (S1, S2, S3) | route: inline (Upgrade `/maestro`, `/ticket/[codigo]`, `/admin`, `/login`, `PlatformShowcase`, `/obra` UIs + neutral Spanish copy) | status: done | evidence: `pnpm test` (44/44 GREEN), `pnpm run typecheck` (0 errors), `pnpm run build` (51 static + SSR) | Risk: item 2 (security: auth UI & client action gates)
- [ ] **T6** (S1, S2, S3) | route: inline + `odd-independent-verifier` (`Risk: item 1, item 2, item 4`) | status: in_progress

## Log

- **L1 (2026-12-08)**: User requested replacing the basic PIN & work-tracking system with industry-standard architecture ("elevemos la logica a algo digno y modderno"), selected WhatsApp for field authentication ("por whatsapp"), and chose direct Meta WhatsApp Cloud API without BSPs ("no no tengo cuenta, quiero hacerlo directo con meta whatsapp cloud api... crea nuevos skills para ello y localiza todas las clis y mcps").
- **L2 (2026-12-08)**: Created `meta-whatsapp-cloud-api` (v1.1) and `supabase-whatsapp-otp-auth` (v1.0) skills in `.agents/skills/`, registered in `AGENTS.md`, and refreshed `.atl/skill-registry.md` (16 skills). Added full advanced webhook architecture (`references/advanced-webhooks.md`, `assets/webhook-router.ts`).
- **L3 (2026-12-08)**: User requested execution ("si, inicia"). Created branch `feat/modern-iam-and-work-tracking` and initialized ODD feature document.
