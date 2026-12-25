import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCanonicalUrl,
  isNonCanonicalVercelHost,
  normalizeCanonicalPath,
} from './seo.ts';

describe('utils/seo', () => {
  describe('normalizeCanonicalPath', () => {
    it('keeps root path as /', () => {
      assert.equal(normalizeCanonicalPath('/'), '/');
      assert.equal(normalizeCanonicalPath(''), '/');
      assert.equal(normalizeCanonicalPath('///'), '/');
    });

    it('removes trailing slashes from single and multi-segment paths', () => {
      assert.equal(normalizeCanonicalPath('/construccion-bardas/'), '/construccion-bardas');
      assert.equal(normalizeCanonicalPath('/construccion-bardas'), '/construccion-bardas');
      assert.equal(
        normalizeCanonicalPath('/construccion-bardas/bonfil/'),
        '/construccion-bardas/bonfil'
      );
      assert.equal(
        normalizeCanonicalPath('/construccion-bardas/bonfil///'),
        '/construccion-bardas/bonfil'
      );
    });

    it('ensures a leading slash', () => {
      assert.equal(normalizeCanonicalPath('construccion-bardas'), '/construccion-bardas');
      assert.equal(
        normalizeCanonicalPath('construccion-bardas/bonfil/'),
        '/construccion-bardas/bonfil'
      );
    });

    it('strips query strings and hash fragments', () => {
      assert.equal(
        normalizeCanonicalPath('/construccion-bardas/?utm_source=google#contacto'),
        '/construccion-bardas'
      );
      assert.equal(normalizeCanonicalPath('/?foo=bar#top'), '/');
      assert.equal(normalizeCanonicalPath('/obra/EBM-2026-TEST/?ref=wa'), '/obra/EBM-2026-TEST');
    });
  });

  describe('buildCanonicalUrl', () => {
    it('builds canonical URLs from string and URL bases', () => {
      assert.equal(
        buildCanonicalUrl('/', 'https://www.elbuenmaestrocancun.com'),
        'https://www.elbuenmaestrocancun.com/'
      );
      assert.equal(
        buildCanonicalUrl('/construccion-bardas/', 'https://www.elbuenmaestrocancun.com/'),
        'https://www.elbuenmaestrocancun.com/construccion-bardas'
      );
      assert.equal(
        buildCanonicalUrl(
          '/construccion-bardas/bonfil/',
          new URL('https://www.elbuenmaestrocancun.com')
        ),
        'https://www.elbuenmaestrocancun.com/construccion-bardas/bonfil'
      );
    });
  });

  describe('isNonCanonicalVercelHost', () => {
    it('detects vercel.app preview and alias hosts case-insensitively', () => {
      assert.equal(isNonCanonicalVercelHost('elbuenmaestro.vercel.app'), true);
      assert.equal(
        isNonCanonicalVercelHost('elbuenmaestro-buu81tvah-hstrejolunas-projects.VERCEL.APP'),
        true
      );
    });

    it('returns false for production custom domains and localhost', () => {
      assert.equal(isNonCanonicalVercelHost('www.elbuenmaestrocancun.com'), false);
      assert.equal(isNonCanonicalVercelHost('elbuenmaestrocancun.com'), false);
      assert.equal(isNonCanonicalVercelHost('localhost'), false);
      assert.equal(isNonCanonicalVercelHost('notvercel.app'), false);
    });
  });
});
