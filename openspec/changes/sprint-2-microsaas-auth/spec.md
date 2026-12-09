# Sprint 2 Spec: MicroSaaS Authentication & Unified Accounts

## 1. Goal
Upgrade El Buen Maestro from isolated role cookies to a unified MicroSaaS authentication architecture powered by Supabase Auth (50,000 MAUs free tier) with Google OAuth (PKCE), Email Magic Link, `public.profiles`, and Postgres RLS.

## 2. Requirements
1. **Database & RLS (`supabase/migrations/20261208000000_auth_profiles.sql`)**:
   - Create `public.profiles` linked to `auth.users(id)` with `role` (`cliente | maestro | admin`) and optional `maestro_id`.
   - Auto-provision `profiles` on signup with `role = 'cliente'` (never trusting `raw_user_meta_data`).
   - Add `cliente_user_id` to `public.tickets`.
   - Enable RLS with `TO authenticated` ownership policies and a `BEFORE UPDATE` trigger preventing client-side `role` or `maestro_id` privilege escalation.
2. **Server-Side Auth & Security (`Risk: item 2 (security: auth-sessions)`)**:
   - PKCE Google OAuth (`/api/auth/google` -> `/api/auth/callback`) and Magic Link (`/api/auth/magic-link`).
   - Store tokens only in `HttpOnly`, `Secure` (prod), `SameSite=Lax` cookies; validate via `supabase.auth.getUser(token)` on the server.
   - Enforce `rateLimit`, server-side Cloudflare Turnstile on Magic Link, CSRF `verifySameOrigin` on POST mutations, and strict open-redirect sanitization (`sanitizeRedirectPath`).
   - Update CSP (`src/modules/security/csp.ts` & `vercel.json`) to allow `https://*.supabase.co` in `connect-src`.
3. **UI Pages (`/login`, `/mi-cuenta`)**:
   - Build `/login` and `/mi-cuenta` using `src/components/ui/` primitives (`Card`, `Button`, `Badge`, `Alert`).
   - Preserve existing `/admin`, `/maestro`, and `/ticket/[codigo]` workflows without breaking changes.
