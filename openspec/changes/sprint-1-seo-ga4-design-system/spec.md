# Sprint 1 Spec: SEO/GA4/CSP Foundation & Reusable UI Library

## 1. Context & Problem
- **GA4 Blocked by CSP**: `vercel.json` and `src/middleware.ts` omit `https://www.googletagmanager.com` and `https://*.google-analytics.com`, blocking `G-NT2539TFKL` loaded by `CookieBanner.astro`.
- **Missing SEM/SPA Tracking**: `ClientRouter` transitions do not emit `page_view` events, and conversion actions (`LeadForm`, WhatsApp CTAs, Google Review badge) emit zero GA4 events.
- **Static Sitemap & Incomplete Entity Schema**: `public/sitemap.xml` is manually maintained and misses `/obra` and `/ticket`; `LocalBusiness` JSON-LD lacks `sameAs` links; `astro.config.mjs` lacks `site`.
- **No Reusable UI Component Library**: Design tokens live inside a 1,137-line `Layout.astro` and are duplicated in `PlatformLayout.astro` and `src/pages/obra/index.astro`.

## 2. Requirements
1. **CSP & Security (`Risk: item 2`)**:
   - Unify CSP definition in `src/modules/security/csp.ts` and keep `vercel.json` synchronized.
   - Allow GA4 (`googletagmanager.com`, `*.google-analytics.com`, `*.analytics.google.com`) and Cloudflare Turnstile (`challenges.cloudflare.com`), preserving `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`.
   - Add automated test verifying `vercel.json` and `src/middleware.ts` CSP parity.
2. **GA4 & Conversion Tracking**:
   - Centralize `SITE_URL` and `GA_MEASUREMENT_ID` in `src/config/site.ts`.
   - Create `src/utils/analytics.ts` with Consent Mode v2-aware `trackEvent` and `trackPageView` on `astro:page-load`.
   - Instrument `LeadForm.astro` (`generate_lead`), WhatsApp links (`whatsapp_click`), and `GoogleReviewBadge.astro` (`review_badge_click`).
3. **Technical SEO**:
   - Set `site` in `astro.config.mjs`.
   - Replace static `public/sitemap.xml` with dynamic `src/pages/sitemap.xml.ts` covering Home, all non-draft content pages, `/obra`, and `/ticket`.
   - Add `sameAs` array to `LocalBusiness` JSON-LD in `Layout.astro`.
4. **Design System & UI Library**:
   - Extract shared CSS custom properties into `src/styles/tokens.css`.
   - Create reusable Astro primitives in `src/components/ui/`: `Button.astro`, `Badge.astro`, `Card.astro`, `SectionHeader.astro`, `Alert.astro`.
   - Consume `tokens.css` across `Layout.astro`, `PlatformLayout.astro`, and `src/pages/obra/index.astro`.
