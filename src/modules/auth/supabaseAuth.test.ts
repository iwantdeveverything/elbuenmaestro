import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  buildGoogleOAuthUrl,
  generatePkcePair,
  getAuthCookieOptions,
  sanitizeRedirectPath,
} from './supabaseAuth.ts';

describe('auth/supabaseAuth', () => {
  it('generates RFC 7636 PKCE verifier and S256 challenge', () => {
    const { verifier, challenge } = generatePkcePair();
    assert.ok(verifier.length >= 43);
    const expected = createHash('sha256').update(verifier).digest('base64url');
    assert.equal(challenge, expected);
  });

  it('blocks open redirects in sanitizeRedirectPath', () => {
    assert.equal(sanitizeRedirectPath('/mi-cuenta'), '/mi-cuenta');
    assert.equal(sanitizeRedirectPath('/ticket/EBM-2026-0001'), '/ticket/EBM-2026-0001');
    assert.equal(sanitizeRedirectPath('https://evil.example/phish'), '/mi-cuenta');
    assert.equal(sanitizeRedirectPath('//evil.example/phish'), '/mi-cuenta');
    assert.equal(sanitizeRedirectPath('/\\evil.example'), '/mi-cuenta');
    assert.equal(sanitizeRedirectPath(''), '/mi-cuenta');
  });

  it('enforces HttpOnly and SameSite=Lax on auth cookies', () => {
    const opts = getAuthCookieOptions(3600);
    assert.equal(opts.httpOnly, true);
    assert.equal(opts.sameSite, 'lax');
    assert.equal(opts.path, '/');
    assert.equal(opts.maxAge, 3600);
  });

  it('builds Google OAuth authorize URL with PKCE S256 parameters', () => {
    const url = new URL(
      buildGoogleOAuthUrl(
        'https://demo.supabase.co',
        'https://elbuenmaestro.vercel.app/api/auth/callback',
        'test-challenge'
      )
    );
    assert.equal(url.origin, 'https://demo.supabase.co');
    assert.equal(url.searchParams.get('provider'), 'google');
    assert.equal(url.searchParams.get('code_challenge'), 'test-challenge');
    assert.equal(url.searchParams.get('code_challenge_method'), 's256');
  });
});
