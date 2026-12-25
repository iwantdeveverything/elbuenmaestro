// @ts-check
import { defineConfig } from 'astro/config';
import vercel from '@astrojs/vercel';

// https://astro.build/config
export default defineConfig({
  site: process.env.PUBLIC_SITE_URL || 'https://www.elbuenmaestrocancun.com',
  trailingSlash: 'never',
  // Astro v5+ removed output: 'hybrid'. The default 'static' mode now supports
  // on-demand rendering on a per-page/route basis using: export const prerender = false;
  adapter: vercel(),
});
