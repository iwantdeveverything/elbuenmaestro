import fs from 'node:fs';
import path from 'node:path';
import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';
import { SITE_URL } from '../config/site.ts';
import { getPageUrl } from '../utils/getPageUrl.ts';
import { buildCanonicalUrl } from '../utils/seo.ts';

export const prerender = true;

interface SitemapEntry {
  loc: string;
  lastmod: string;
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

function getPageLastMod(pageId: string, fallbackDate: string): string {
  const baseDir = path.join(process.cwd(), 'src/content/pages');
  for (const ext of ['.md', '.mdx']) {
    const filePath = path.join(baseDir, `${pageId}${ext}`);
    try {
      const stats = fs.statSync(filePath);
      return stats.mtime.toISOString().slice(0, 10);
    } catch {
      // Try next extension or fall back to build date
    }
  }
  return fallbackDate;
}

export const GET: APIRoute = async ({ site }) => {
  const baseUrl = (site?.toString() || SITE_URL).replace(/\/+$/, '');
  const buildDate = new Date().toISOString().slice(0, 10);
  const pages = await getCollection('pages');

  const homeEntries: SitemapEntry[] = [];
  const hubEntries: SitemapEntry[] = [];
  const spokeEntries: SitemapEntry[] = [];

  for (const page of pages) {
    if (page.data.type === 'legal') {
      continue;
    }

    const pagePath = getPageUrl(page);
    const loc = buildCanonicalUrl(pagePath, baseUrl);
    const lastmod = getPageLastMod(page.id, buildDate);

    if (page.id === 'index') {
      homeEntries.push({
        loc,
        lastmod,
        changefreq: 'weekly',
        priority: '1.0',
      });
    } else if (page.data.type === 'hub') {
      hubEntries.push({
        loc,
        lastmod,
        changefreq: 'monthly',
        priority: '0.8',
      });
    } else {
      spokeEntries.push({
        loc,
        lastmod,
        changefreq: 'monthly',
        priority: '0.6',
      });
    }
  }

  hubEntries.sort((a, b) => a.loc.localeCompare(b.loc));
  spokeEntries.sort((a, b) => a.loc.localeCompare(b.loc));

  // Public indexable platform route (/ticket is noindex and intentionally excluded)
  const platformEntries: SitemapEntry[] = [
    {
      loc: buildCanonicalUrl('/obra', baseUrl),
      lastmod: buildDate,
      changefreq: 'daily',
      priority: '0.8',
    },
  ];

  const entries: SitemapEntry[] = [
    ...homeEntries,
    ...hubEntries,
    ...platformEntries,
    ...spokeEntries,
  ];

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries
  .map(
    (entry) => `  <url>
    <loc>${escapeXml(entry.loc)}</loc>
    <lastmod>${entry.lastmod}</lastmod>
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
