# Supabase Auth Send SMS Hook -> Meta WhatsApp Cloud API

## Why `SEND_SMS` Hook?

Supabase's native `channel: 'whatsapp'` option in `signInWithOtp` only supports Twilio / Twilio Verify. Configuring the **Send SMS Hook** (`SEND_SMS`) intercepts every Supabase Auth phone OTP (`{ user, sms: { otp } }`) and routes it directly through Meta WhatsApp Cloud API — keeping full native Supabase JWTs, refresh tokens, `auth.uid()`, and Postgres RLS.

## 1. Prerequisites in Supabase Auth

- Enable **Phone** provider (`GOTRUE_EXTERNAL_PHONE_ENABLED=true`).
- Disable automatic phone confirmation (`GOTRUE_SMS_AUTOCONFIRM=false`), otherwise signups skip OTP generation and the hook never fires.
- Generate a hook secret:
  ```bash
  echo "v1,whsec_$(openssl rand -base64 32)"
  ```

## 2. Hosted Supabase Cloud Configuration

1. Deploy `assets/send-sms-hook.ts` as a Supabase Edge Function (`supabase functions deploy send-sms-whatsapp --no-verify-jwt`) or an HTTPS Astro/Vercel API route (`/api/auth/hooks/send-sms`).
2. In **Supabase Dashboard > Authentication > Hooks**, enable **Send SMS** (HTTP), set the HTTPS URI, and paste `SEND_SMS_HOOK_SECRET`.
3. Store secrets in Supabase Edge Function secrets (or Vercel env):
   - `SEND_SMS_HOOK_SECRET`
   - `WHATSAPP_ACCESS_TOKEN`
   - `WHATSAPP_PHONE_NUMBER_ID`
   - `WHATSAPP_OTP_TEMPLATE` (e.g. `ebm_login_otp_es`)
   - `WHATSAPP_GRAPH_VERSION` (`v27.0`)

## 3. Local Development (`supabase/config.toml`)

```toml
[auth.sms]
enable_signup = true
enable_confirmations = true

[auth.hook.send_sms]
enabled = true
uri = "http://host.docker.internal:54321/functions/v1/send-sms-whatsapp"
secrets = "env(SEND_SMS_HOOK_SECRET)"
```

## 4. Security Checklist

- Always validate `standardwebhooks` signature before parsing `user.phone` or `sms.otp`.
- Enforce Turnstile + per-IP (`<= 5 / 15 min`) and per-phone (`<= 3 / 10 min`) rate limiting on the public OTP request endpoint.
- Never log `sms.otp` or `WHATSAPP_ACCESS_TOKEN`.
- For `maestros` portal onboarding, restrict signup or validate active maestro phone allowlist via `BEFORE_USER_CREATED` hook or post-verify role assignment so random phones receive `role = 'cliente'`, never `'maestro'` or `'admin'`.
