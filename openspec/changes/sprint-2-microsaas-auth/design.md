# Sprint 2 Design: Auth & RLS Architecture

## 1. Auth Flow (SSR PKCE + Cookies)
- `GET /api/auth/google`: generates PKCE `code_verifier` + `code_challenge` (S256), stores verifier in `ebm_pkce_verifier` (`HttpOnly`, `SameSite=Lax`, 10m TTL), redirects to Supabase `/auth/v1/authorize?provider=google`.
- `POST /api/auth/magic-link`: verifies `verifySameOrigin`, `checkRateLimit`, and `verifyTurnstileToken`, then calls Supabase `/auth/v1/otp` (`create_user: true`).
- `GET /api/auth/callback`: exchanges `code` + `ebm_pkce_verifier` via `/auth/v1/token?grant_type=pkce` (or verifies `token_hash` via `/auth/v1/verify`), sets `ebm_auth_access` and `ebm_auth_refresh` `HttpOnly` cookies, and redirects to sanitized `next` (`/mi-cuenta`).
- `POST /api/auth/logout`: verifies `verifySameOrigin`, clears auth cookies, redirects to `/login`.

## 2. Privilege Escalation & BOLA Prevention
- `profiles` trigger `prevent_profile_role_escalation` blocks updates to `role` or `maestro_id` unless executed by `service_role` or `postgres`.
- `getAuthenticatedProfile(cookies)` always validates the JWT with Supabase Auth `getUser()` and queries `profiles` by `user.id`.
