import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';
import { SITE_URL } from '../config/site.ts';
import { getPageUrl } from '../utils/getPageUrl.ts';

export const prerender = true;

interface SitemapEntry {
  loc: string;
  changefreq: 'daily' | 'weekly' | 'monthly';
  priority: string;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export const GET: APIRoute = async ({ site }) => {
  const baseUrl = (site?.toString() || SITE_URL).replace(/\/+$/, '');
  const pages = await getCollection('pages');

  const entries: SitemapEntry[] = [];

  for (const page of pages) {
    const path = getPageUrl(page);
    const isHome = page.id === 'index';
    const isHub = page.data.type === 'hub' && !isHome;
    const isLegal = page.data.type === 'legal';

    entries.push({
      loc: `${baseUrl}${path}`,
      changefreq: isHome ? 'weekly' : 'monthly',
      priority: isHome ? '1.0' : isHub ? '0.8' : isLegal ? '0.3' : '0.6',
    });
  }

  // Dynamic public platform routes (indexable)
  entries.push(
    {
      loc: `${baseUrl}/obra`,
      changefreq: 'daily',
      priority: '0.8',
    },
    {
      loc: `${baseUrl}/ticket`,
      changefreq: 'monthly',
      priority: '0.5',
    }
  );

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries
  .map(
    (entry) => `  <url>
    <loc>${escapeXml(entry.loc)}</loc>
    <changefreq>${entry.changefreq}</changefreq>
    <priority>${entry.priority}</priority>
  </url>`
  )
  .join('\n')}
</urlset>
`;

  return new Response(xml, {
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
    },
  });
};
