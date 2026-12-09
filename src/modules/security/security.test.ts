import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeAgreementHash,
  computeClientAccessToken,
  createAdminSessionToken,
  createClienteTicketSessionToken,
  createMaestroSessionToken,
  createOtpTransactionToken,
  revokeSessionToken,
  verifyAdminSessionCookie,
  verifyClientAccessToken,
  verifyClienteTicketSessionCookie,
  verifyMaestroSessionCookie,
  verifyOtpTransactionToken,
  verifyPhoneLast4ConstantTime,
  verifySecretConstantTime,
} from './session.ts';
import { checkRateLimit, resetRateLimits } from './rateLimit.ts';
import { hashPin, verifyPinHash } from './pinHash.ts';
import { validateJsonMutationRequest } from './csrf.ts';
import { validateImageBuffer, validateImageDataUrl, validateSignatureDataUrl } from './uploadValidation.ts';
import { verifyTurnstileToken } from './turnstile.ts';
import { getAdminPassword } from '../tickets/infrastructure/repositoryFactory.ts';

const TEST_SECRET = '0123456789abcdef0123456789abcdef-test-secret';
const VALID_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

describe('security/session', () => {
  it('signs, verifies, domain-separates, and revokes session tokens', () => {
    const token = createAdminSessionToken(60, TEST_SECRET);
    const verified = verifyAdminSessionCookie(token, TEST_SECRET);
    assert.ok(verified);
    assert.equal(verified.role, 'admin');

    const [data, sig] = token.split('.');
    // Flip first char of signature AND test trailing-bit / padding malleability
    const firstFlipped = `${sig[0] === 'A' ? 'B' : 'A'}${sig.slice(1)}`;
    assert.equal(verifyAdminSessionCookie(`${data}.${firstFlipped}`, TEST_SECRET), null);
    const lastFlipped = `${sig.slice(0, -1)}${sig.endsWith('a') ? 'b' : 'a'}`;
    assert.equal(verifyAdminSessionCookie(`${data}.${lastFlipped}`, TEST_SECRET), null);
    assert.equal(verifyAdminSessionCookie(`${data}.${sig}=`, TEST_SECRET), null);

    // Role domain separation via HKDF
    assert.equal(verifyMaestroSessionCookie(token, TEST_SECRET), null);

    // Logout revocation
    revokeSessionToken(token, 'admin', TEST_SECRET);
    assert.equal(verifyAdminSessionCookie(token, TEST_SECRET), null);
  });

  it('signs and verifies maestro and cliente_ticket session tokens', () => {
    const mToken = createMaestroSessionToken('maestro-roberto-1', 60, TEST_SECRET);
    const mVerified = verifyMaestroSessionCookie(mToken, TEST_SECRET);
    assert.ok(mVerified);
    assert.equal(mVerified.maestroId, 'maestro-roberto-1');

    const cToken = createClienteTicketSessionToken('ebm-2026-canc', 60, TEST_SECRET);
    assert.ok(verifyClienteTicketSessionCookie(cToken, 'EBM-2026-CANC', TEST_SECRET));
    assert.equal(verifyClienteTicketSessionCookie(cToken, 'EBM-2026-OBRA', TEST_SECRET), null);

    const txToken = createOtpTransactionToken(
      '+529981112233',
      'maestro_login',
      '1.2.3.4',
      300,
      TEST_SECRET
    );
    assert.ok(
      verifyOtpTransactionToken(txToken, '+529981112233', 'maestro_login', '1.2.3.4', TEST_SECRET)
    );
    assert.equal(
      verifyOtpTransactionToken(txToken, '+529989999999', 'maestro_login', '1.2.3.4', TEST_SECRET),
      null
    );
    assert.equal(
      verifyOtpTransactionToken(txToken, '+529981112233', 'cliente_verify', '1.2.3.4', TEST_SECRET),
      null
    );
    assert.equal(
      verifyOtpTransactionToken(txToken, '+529981112233', 'maestro_login', '5.6.7.8', TEST_SECRET),
      null
    );
  });

  it('verifies client capability tokens and phone last-4 digits in constant time', () => {
    const cap = computeClientAccessToken('t-1', 'EBM-2026-CANC', TEST_SECRET);
    assert.equal(verifyClientAccessToken(cap, 't-1', 'EBM-2026-CANC', TEST_SECRET), true);
    assert.equal(verifyClientAccessToken(cap, 't-2', 'EBM-2026-CANC', TEST_SECRET), false);

    assert.equal(verifyPhoneLast4ConstantTime('5678', '529982345678'), true);
    assert.equal(verifyPhoneLast4ConstantTime('5679', '529982345678'), false);
    assert.equal(verifyPhoneLast4ConstantTime('78', '529982345678'), false);
  });

  it('rejects expired tokens and compares secrets in constant time', () => {
    const token = createAdminSessionToken(-10, TEST_SECRET);
    assert.equal(verifyAdminSessionCookie(token, TEST_SECRET), null);
    assert.equal(verifySecretConstantTime('secret-123', 'secret-123'), true);
    assert.equal(verifySecretConstantTime('short', 'much-longer-secret'), false);
  });

  it('computes deterministic SHA-256 agreement hashes that detect changes', () => {
    const base = {
      codigo: 'EBM-2026-CANC',
      presupuestoDetalle: 'Barda 15m',
      presupuestoManoObra: 12000,
      presupuestoMaterialesEstimado: 8500,
      firmaMaestroNombre: 'Roberto',
      firmaClienteNombre: 'Mariana',
      timestampIso: '2026-12-03T20:00:00.000Z',
    };
    const h1 = computeAgreementHash(base);
    const h2 = computeAgreementHash({ ...base, presupuestoManoObra: 12001 });
    assert.equal(h1.length, 64);
    assert.notEqual(h1, h2);
  });
});

describe('security/pinHash (scrypt KDF)', () => {
  it('hashes PINs with salted scrypt and rejects wrong or plaintext hashes', () => {
    const h = hashPin('3090');
    assert.ok(h.startsWith('scrypt$131072$8$1$'));
    assert.equal(verifyPinHash('3090', h), true);
    assert.equal(verifyPinHash('3091', h), false);
    assert.equal(verifyPinHash('3090', '3090'), false);
    assert.throws(() => hashPin('12'));
  });
});

describe('security/csrf & uploadValidation & fail-closed env', () => {
  it('fails closed when Origin and Referer are omitted or Content-Type is not JSON', () => {
    const url = new URL('https://elbuenmaestrocancun.com/api/tickets/action');

    const noOriginReq = new Request(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(validateJsonMutationRequest(noOriginReq, url).ok, false);

    const textPlainReq = new Request(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain', Origin: url.origin },
      body: '{}',
    });
    assert.equal(validateJsonMutationRequest(textPlainReq, url).status, 415);

    const validReq = new Request(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: url.origin },
      body: '{}',
    });
    assert.equal(validateJsonMutationRequest(validReq, url).ok, true);
  });

  it('rejects external URLs, SVGs, and forged magic bytes in image/signature uploads', () => {
    assert.ok(validateImageDataUrl(VALID_PNG));
    assert.ok(validateSignatureDataUrl(VALID_PNG));

    assert.throws(() => validateImageDataUrl('https://evil.example/tracker.png'));
    assert.throws(() =>
      validateSignatureDataUrl('data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciPjwvc3ZnPg==')
    );
    assert.throws(() =>
      validateImageDataUrl('data:image/png;base64,bm90LWEtcmVhbC1wbmdmaWxl')
    );
    assert.throws(() =>
      validateImageBuffer(Buffer.from('not-a-png'), 'image/png', 1024)
    );
    assert.ok(
      validateImageBuffer(
        Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'),
        'image/png',
        1024
      )
    );
  });

  it('fails closed in production when ADMIN_PASSWORD or TURNSTILE_SECRET_KEY is missing/placeholder', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevAdminPass = process.env.ADMIN_PASSWORD;
    const prevTurnstile = process.env.TURNSTILE_SECRET_KEY;

    try {
      process.env.NODE_ENV = 'production';
      process.env.ADMIN_PASSWORD = 'change-me-to-a-strong-password';
      assert.throws(() => getAdminPassword());

      process.env.TURNSTILE_SECRET_KEY = '';
      const turnstileRes = await verifyTurnstileToken('dummy-token', '1.2.3.4');
      assert.equal(turnstileRes.ok, false);
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      if (prevAdminPass === undefined) delete process.env.ADMIN_PASSWORD;
      else process.env.ADMIN_PASSWORD = prevAdminPass;
      if (prevTurnstile === undefined) delete process.env.TURNSTILE_SECRET_KEY;
      else process.env.TURNSTILE_SECRET_KEY = prevTurnstile;
    }
  });
});

describe('security/rateLimit', () => {
  it('enforces max attempts within window and resets after window expires', () => {
    resetRateLimits();
    const cfg = { maxAttempts: 2, windowMs: 10_000 };
    assert.equal(checkRateLimit('login:1.2.3.4', cfg, 1000).allowed, true);
    assert.equal(checkRateLimit('login:1.2.3.4', cfg, 2000).allowed, true);
    assert.equal(checkRateLimit('login:1.2.3.4', cfg, 3000).allowed, false);
    assert.equal(checkRateLimit('login:1.2.3.4', cfg, 12_500).allowed, true);
  });
});

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CSP_HEADER } from './csp.ts';

describe('security/csp parity & hardening', () => {
  it('keeps Astro middleware CSP synchronized with vercel.json and allows GA4 + Turnstile', () => {
    const vercelConfig = JSON.parse(
      readFileSync(resolve(process.cwd(), 'vercel.json'), 'utf8')
    ) as { headers?: Array<{ headers?: Array<{ key: string; value: string }> }> };

    const cspEntry = vercelConfig.headers?.[0]?.headers?.find(
      (h) => h.key === 'Content-Security-Policy'
    );

    assert.ok(cspEntry, 'vercel.json must define Content-Security-Policy');
    assert.equal(cspEntry.value, CSP_HEADER);
    assert.match(CSP_HEADER, /https:\/\/www\.googletagmanager\.com/);
    assert.match(CSP_HEADER, /https:\/\/www\.google-analytics\.com/);
    assert.match(CSP_HEADER, /https:\/\/challenges\.cloudflare\.com/);
    assert.match(CSP_HEADER, /object-src 'none'/);
    assert.match(CSP_HEADER, /frame-ancestors 'none'/);
  });
});
