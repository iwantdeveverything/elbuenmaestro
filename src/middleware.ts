import { defineMiddleware } from 'astro:middleware';
import { CSP_HEADER } from './modules/security/csp.ts';
import { isNonCanonicalVercelHost } from './utils/seo.ts';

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
      path.startsWith('/ticket') ||
      path.startsWith('/login') ||
      path.startsWith('/mi-cuenta'))
  ) {
    response.headers.set('Cache-Control', 'no-store, max-age=0');
    response.headers.set('X-Robots-Tag', 'noindex, nofollow');
  }

  if (isNonCanonicalVercelHost(context.url.hostname)) {
    response.headers.set('X-Robots-Tag', 'noindex, nofollow');
  }

  return response;
});
