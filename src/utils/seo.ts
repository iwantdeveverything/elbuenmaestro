/**
 * Canonical URL and host SEO helpers.
 *
 * Single source of truth for canonical path normalization across Layout,
 * BreadcrumbList JSON-LD, sitemap.xml, and middleware.
 */

export function normalizeCanonicalPath(path: string): string {
  const withoutQueryOrHash = path.trim().split(/[?#]/, 1)[0] ?? '';
  if (!withoutQueryOrHash || withoutQueryOrHash === '/') {
    return '/';
  }

  const withLeadingSlash = withoutQueryOrHash.startsWith('/')
    ? withoutQueryOrHash
    : `/${withoutQueryOrHash}`;

  const trimmed = withLeadingSlash.replace(/\/+$/, '');
  return trimmed || '/';
}

export function buildCanonicalUrl(path: string, site: string | URL): string {
  const base = (site instanceof URL ? site.toString() : site).replace(/\/+$/, '');
  return `${base}${normalizeCanonicalPath(path)}`;
}

export function isNonCanonicalVercelHost(hostname: string): boolean {
  return hostname.toLowerCase().endsWith('.vercel.app');
}
