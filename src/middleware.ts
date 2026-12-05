import { defineMiddleware } from 'astro:middleware';

const CSP_HEADER =
  "default-src 'self'; script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https:; connect-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self';";

export const onRequest = defineMiddleware(async (context, next) => {
  const response = await next();

  response.headers.set('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
  response.headers.set('X-Frame-Options', 'DENY');
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  response.headers.set('Content-Security-Policy', CSP_HEADER);

  const path = context.url.pathname;
  const isPublicOgCard = path.startsWith('/api/og/');
  if (
    !isPublicOgCard &&
    (path.startsWith('/api/') ||
      path.startsWith('/admin') ||
      path.startsWith('/maestro') ||
      path.startsWith('/ticket'))
  ) {
    response.headers.set('Cache-Control', 'no-store, max-age=0');
  }

  return response;
});
