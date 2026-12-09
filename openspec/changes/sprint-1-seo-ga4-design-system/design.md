# Sprint 1 Design: Architecture & Component Contracts

## 1. Security & CSP Architecture
- `src/modules/security/csp.ts` exports `CSP_HEADER` as the single source of truth for `src/middleware.ts`.
- `vercel.json` mirrors the exact `CSP_HEADER` string for static/prerendered edge responses.
- Directives:
  - `default-src 'self'`
  - `script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com https://www.googletagmanager.com`
  - `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com`
  - `font-src 'self' https://fonts.gstatic.com`
  - `img-src 'self' data: https:`
  - `connect-src 'self' https://challenges.cloudflare.com https://www.google-analytics.com https://*.google-analytics.com https://*.analytics.google.com https://www.googletagmanager.com`
  - `frame-src https://challenges.cloudflare.com`
  - `object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`

## 2. Analytics & Consent Mode v2
- `CookieBanner.astro` reads `GA_MEASUREMENT_ID` via `data-ga-id` attribute rendered from `src/config/site.ts`.
- `src/utils/analytics.ts` provides `trackEvent(name, params)` and `initAnalyticsDelegation()` using event delegation on `[data-track-event]` attributes.
- `Layout.astro` listens to `astro:page-load` and fires `page_view` only after initial load (preventing double-counting with `gtag('config')`).

## 3. Dynamic Sitemap & Schema
- `src/pages/sitemap.xml.ts` (`export const prerender = true`) queries `getCollection('pages')`, builds URLs via `getPageUrl(page)`, and appends `/obra` and `/ticket`.
- `Layout.astro` injects `sameAs` on `LocalBusiness` using `SAME_AS_URLS` from `src/config/site.ts`.

## 4. UI Component Library (`src/components/ui/`)
- `src/styles/tokens.css`: All color, typography (`clamp`), spacing, glassmorphism, radius, and focus/validation ring tokens.
- `Button.astro`: `variant?: 'primary' | 'secondary' | 'whatsapp' | 'ghost' | 'danger'`, `size?: 'sm' | 'md' | 'lg'`, `href?: string`, `fullWidth?: boolean`, `trackEvent?: string`, `trackLocation?: string`.
- `Badge.astro`: `variant?: 'amber' | 'success' | 'warning' | 'danger' | 'neutral'`, `size?: 'sm' | 'md'`.
- `Card.astro`: `variant?: 'default' | 'elevated' | 'interactive'`, `padding?: 'sm' | 'md' | 'lg'`.
- `SectionHeader.astro`: `eyebrow?: string`, `title: string`, `subtitle?: string`, `align?: 'left' | 'center'`.
- `Alert.astro`: `variant?: 'info' | 'success' | 'warning' | 'error'`, `role?: 'alert' | 'status'`.
