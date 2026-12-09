---
name: supabase-whatsapp-otp-auth
description: "Trigger: whatsapp otp, send sms hook, supabase phone auth, field worker login. Connect Supabase Auth Send SMS Hook to Meta WhatsApp Cloud API."
license: Apache-2.0
metadata:
  author: "enderor"
  version: "1.0"
---

## Activation Contract

Load this skill whenever replacing legacy PINs or shared passwords with passwordless WhatsApp OTP login backed by Supabase Auth (`auth.users`, `public.profiles`, RLS) and Meta WhatsApp Cloud API (without Twilio).

## Hard Rules

- Never store or scan 4-digit PINs or issue custom unverified phone cookies; authenticate via Supabase Auth `signInWithOtp({ phone })` + `verifyOtp({ phone, token, type: 'sms' })`.
- Verify every `SEND_SMS` HTTP hook request with `standardwebhooks` against `SEND_SMS_HOOK_SECRET` (`v1,whsec_...` stripped) before calling Meta Graph API.
- Enforce Cloudflare Turnstile `siteverify` plus per-IP and per-phone rate limits on OTP request/verify routes to prevent OTP-pumping abuse.
- Return HTTP `200` `{}` only after Meta Cloud API returns a message ID; return `500` on delivery failure so Supabase Auth fails closed.
- Derive actor identity, `role`, and `maestro_id` exclusively from server-verified Supabase JWT (`getUser()`) + `public.profiles`.

## Decision Gates

| Scenario | Implementation |
| --- | --- |
| Direct Meta Cloud API (no Twilio) | Enable Supabase `SEND_SMS` HTTP hook -> Edge Function / SSR endpoint -> Meta `authentication` template |
| Local dev without hosted hook | Local `supabase/config.toml` `[auth.hook.send_sms]` + `@whatsapp-cloudapi/cli` (`wa-emulator`) |
| Legacy Twilio already paid | Native `signInWithOtp({ phone, options: { channel: 'whatsapp' } })` |
| Client ticket claiming | Verify phone OTP -> link `tickets.cliente_user_id = auth.uid()` in Postgres |

## Execution Steps

1. Configure `SEND_SMS` hook settings and `GOTRUE_HOOK_SEND_SMS_*` variables per `references/send-sms-hook-guide.md`.
2. Deploy the signed webhook receiver from `assets/send-sms-hook.ts`.
3. Add Turnstile + rate-limited `/api/auth/whatsapp/request-otp` and `/api/auth/whatsapp/verify-otp` endpoints setting `HttpOnly`, `Secure`, `SameSite=Lax` auth cookies.
4. Map verified E.164 phone (`+52XXXXXXXXXX`) to `public.profiles` and `public.maestros` (`user_id` / `maestro_id`) with RLS policies using `(select auth.uid())`.
5. Run `appsec-web-api` audit script and verify OTP expiry, invalid signature rejection, and cross-user isolation.

## Output Contract

Return:
- Hook endpoint / Edge Function location and signature verification status.
- Supabase Auth & Meta Cloud API environment variables required.
- RLS and test results covering OTP verification, rate limiting, and RBAC ownership.

## References

- `references/send-sms-hook-guide.md` — Supabase `SEND_SMS` hook setup (Cloud & local `config.toml`), phone auth settings, and security checklist.
- `assets/send-sms-hook.ts` — Production-ready Supabase `SEND_SMS` HTTP hook handler dispatching Meta WhatsApp Cloud API OTP templates.
