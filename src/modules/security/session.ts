import { createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { isProductionEnv } from './env.ts';

export const ADMIN_SESSION_COOKIE = 'ebm_admin_session';
export const MAESTRO_SESSION_COOKIE = 'ebm_maestro_session';
export const CLIENTE_TICKET_COOKIE = 'ebm_cliente_ticket';
export const OTP_TX_COOKIE = 'ebm_otp_tx';

const KNOWN_PLACEHOLDER_SECRETS = new Set([
  'replace-with-at-least-32-random-characters',
  'your-session-secret-here-at-least-32-chars',
  'changeme-changeme-changeme-changeme',
]);

export interface AdminSessionPayload {
  role: 'admin';
  jti: string;
  iat: number;
  exp: number;
}

export interface MaestroSessionPayload {
  role: 'maestro';
  maestroId: string;
  jti: string;
  iat: number;
  exp: number;
}

export interface ClienteTicketSessionPayload {
  role: 'cliente_ticket';
  codigo: string;
  jti: string;
  iat: number;
  exp: number;
}

export interface OtpTransactionPayload {
  role: 'otp_tx';
  phoneE164: string;
  purpose: string;
  ipHash: string;
  jti: string;
  iat: number;
  exp: number;
}

type SessionPayload =
  | AdminSessionPayload
  | MaestroSessionPayload
  | ClienteTicketSessionPayload
  | OtpTransactionPayload;

let devFallbackSecret: Buffer | null = null;
const revokedJtis = new Map<string, number>();
const MAX_REVOKED_JTIS = 5000;

function pruneRevokedJtis(now = Date.now()): void {
  for (const [jti, exp] of revokedJtis) {
    if (exp <= now) revokedJtis.delete(jti);
  }
  while (revokedJtis.size > MAX_REVOKED_JTIS) {
    const oldestKey = revokedJtis.keys().next().value;
    if (!oldestKey) break;
    revokedJtis.delete(oldestKey);
  }
}

function getMasterSecret(): Buffer {
  const envSecret = (
    (typeof import.meta !== 'undefined' && (import.meta as any).env?.SESSION_SECRET) ||
    process.env.SESSION_SECRET ||
    ''
  ).trim();

  const isPlaceholder = KNOWN_PLACEHOLDER_SECRETS.has(envSecret);

  if (envSecret && envSecret.length >= 32 && !isPlaceholder) {
    return Buffer.from(envSecret, 'utf8');
  }

  if (isProductionEnv()) {
    throw new Error(
      'SESSION_SECRET must be configured with at least 32 non-placeholder random characters in production.'
    );
  }

  if (!devFallbackSecret) {
    devFallbackSecret = randomBytes(32);
  }
  return devFallbackSecret;
}

function deriveRoleSigningKey(masterSecret: Buffer, role: SessionPayload['role']): Buffer {
  const contextLabel = `ebm-${role}-session-v1`;
  return Buffer.from(
    hkdfSync('sha256', masterSecret, Buffer.from('elbuenmaestro-salt-v1'), Buffer.from(contextLabel), 32)
  );
}

export function signSessionToken(payload: SessionPayload, secretOverride?: string): string {
  const master = secretOverride ? Buffer.from(secretOverride, 'utf8') : getMasterSecret();
  const signingKey = deriveRoleSigningKey(master, payload.role);
  const data = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = createHmac('sha256', signingKey).update(data).digest('base64url');
  return `${data}.${sig}`;
}

export function verifySessionToken<T extends SessionPayload>(
  token: string | undefined | null,
  expectedRole: T['role'],
  secretOverride?: string
): T | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [data, sig] = parts;
  if (!data || !sig) return null;

  try {
    const master = secretOverride ? Buffer.from(secretOverride, 'utf8') : getMasterSecret();
    const signingKey = deriveRoleSigningKey(master, expectedRole);
    const expectedSigBuf = Buffer.from(
      createHmac('sha256', signingKey).update(data).digest('base64url'),
      'utf8'
    );
    const actualSigBuf = Buffer.from(sig, 'utf8');

    if (
      expectedSigBuf.length !== actualSigBuf.length ||
      !timingSafeEqual(expectedSigBuf, actualSigBuf)
    ) {
      return null;
    }

    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as Partial<T>;
    if (parsed.role !== expectedRole) return null;
    if (typeof parsed.exp !== 'number' || Date.now() > parsed.exp) return null;
    if (!parsed.jti || typeof parsed.jti !== 'string') return null;

    pruneRevokedJtis();
    if (revokedJtis.has(parsed.jti)) return null;

    if (expectedRole === 'maestro' && !(parsed as Partial<MaestroSessionPayload>).maestroId) {
      return null;
    }
    if (expectedRole === 'cliente_ticket' && !(parsed as Partial<ClienteTicketSessionPayload>).codigo) {
      return null;
    }
    if (
      expectedRole === 'otp_tx' &&
      (!(parsed as Partial<OtpTransactionPayload>).phoneE164 ||
        !(parsed as Partial<OtpTransactionPayload>).purpose ||
        !(parsed as Partial<OtpTransactionPayload>).ipHash)
    ) {
      return null;
    }

    return parsed as T;
  } catch {
    return null;
  }
}

export function revokeSessionToken(
  token: string | undefined | null,
  role: SessionPayload['role'],
  secretOverride?: string
): void {
  const verified = verifySessionToken(token, role, secretOverride);
  if (!verified) return;
  pruneRevokedJtis();
  revokedJtis.set(verified.jti, verified.exp);
}

export function createAdminSessionToken(ttlSeconds = 60 * 60 * 8, secretOverride?: string): string {
  const now = Date.now();
  return signSessionToken(
    {
      role: 'admin',
      jti: randomBytes(16).toString('hex'),
      iat: now,
      exp: now + ttlSeconds * 1000,
    },
    secretOverride
  );
}

export function verifyAdminSessionCookie(
  cookieValue: string | undefined | null,
  secretOverride?: string
): AdminSessionPayload | null {
  return verifySessionToken<AdminSessionPayload>(cookieValue, 'admin', secretOverride);
}

export function createMaestroSessionToken(
  maestroId: string,
  ttlSeconds = 60 * 60 * 12,
  secretOverride?: string
): string {
  const now = Date.now();
  return signSessionToken(
    {
      role: 'maestro',
      maestroId,
      jti: randomBytes(16).toString('hex'),
      iat: now,
      exp: now + ttlSeconds * 1000,
    },
    secretOverride
  );
}

export function verifyMaestroSessionCookie(
  cookieValue: string | undefined | null,
  secretOverride?: string
): MaestroSessionPayload | null {
  return verifySessionToken<MaestroSessionPayload>(cookieValue, 'maestro', secretOverride);
}

export function createClienteTicketSessionToken(
  codigo: string,
  ttlSeconds = 60 * 60 * 24 * 3,
  secretOverride?: string
): string {
  const now = Date.now();
  return signSessionToken(
    {
      role: 'cliente_ticket',
      codigo: codigo.trim().toUpperCase(),
      jti: randomBytes(16).toString('hex'),
      iat: now,
      exp: now + ttlSeconds * 1000,
    },
    secretOverride
  );
}

export function verifyClienteTicketSessionCookie(
  cookieValue: string | undefined | null,
  expectedCodigo: string,
  secretOverride?: string
): ClienteTicketSessionPayload | null {
  const verified = verifySessionToken<ClienteTicketSessionPayload>(
    cookieValue,
    'cliente_ticket',
    secretOverride
  );
  if (!verified) return null;
  if (verified.codigo !== expectedCodigo.trim().toUpperCase()) return null;
  return verified;
}

function hashClientIp(ip: string): string {
  return createHash('sha256').update(ip.trim(), 'utf8').digest('hex').slice(0, 16);
}

/**
 * Creates a short-lived Turnstile-attested OTP transaction token bound to phone, purpose, and client IP.
 */
export function createOtpTransactionToken(
  phoneE164: string,
  purpose: string,
  clientIp: string,
  ttlSeconds = 300,
  secretOverride?: string
): string {
  const now = Date.now();
  return signSessionToken(
    {
      role: 'otp_tx',
      phoneE164,
      purpose,
      ipHash: hashClientIp(clientIp),
      jti: randomBytes(16).toString('hex'),
      iat: now,
      exp: now + ttlSeconds * 1000,
    },
    secretOverride
  );
}

export function verifyOtpTransactionToken(
  cookieValue: string | undefined | null,
  expectedPhoneE164: string,
  expectedPurpose: string,
  clientIp: string,
  secretOverride?: string
): OtpTransactionPayload | null {
  const verified = verifySessionToken<OtpTransactionPayload>(cookieValue, 'otp_tx', secretOverride);
  if (!verified) return null;
  if (
    !verifySecretConstantTime(verified.phoneE164, expectedPhoneE164) ||
    !verifySecretConstantTime(verified.purpose, expectedPurpose) ||
    !verifySecretConstantTime(verified.ipHash, hashClientIp(clientIp))
  ) {
    return null;
  }
  return verified;
}

/**
 * Stateless HMAC-SHA256 capability token for private client WhatsApp links (`/ticket/[codigo]?t=...`).
 */
export function computeClientAccessToken(
  ticketId: string,
  codigo: string,
  secretOverride?: string
): string {
  const master = secretOverride ? Buffer.from(secretOverride, 'utf8') : getMasterSecret();
  const key = Buffer.from(
    hkdfSync(
      'sha256',
      master,
      Buffer.from('elbuenmaestro-salt-v1'),
      Buffer.from('ebm-client-capability-v1'),
      32
    )
  );
  const message = `${ticketId}:${codigo.trim().toUpperCase()}`;
  return createHmac('sha256', key).update(message, 'utf8').digest('base64url').slice(0, 22);
}

export function verifyClientAccessToken(
  providedToken: string | undefined | null,
  ticketId: string,
  codigo: string,
  secretOverride?: string
): boolean {
  if (!providedToken || typeof providedToken !== 'string') return false;
  const expected = computeClientAccessToken(ticketId, codigo, secretOverride);
  return verifySecretConstantTime(providedToken.trim(), expected);
}

export function verifyPhoneLast4ConstantTime(inputLast4: string, fullPhone: string): boolean {
  const cleanInput = inputLast4.replace(/\D/g, '');
  const cleanPhone = fullPhone.replace(/\D/g, '');
  if (cleanInput.length !== 4 || cleanPhone.length < 4) return false;
  const expectedLast4 = cleanPhone.slice(-4);
  return verifySecretConstantTime(cleanInput, expectedLast4);
}

/**
 * Constant-time comparison for secrets of arbitrary length by comparing fixed-size SHA-256 digests.
 */
export function verifySecretConstantTime(input: string, expected: string): boolean {
  const inputDigest = createHash('sha256').update(input, 'utf8').digest();
  const expectedDigest = createHash('sha256').update(expected, 'utf8').digest();
  return timingSafeEqual(inputDigest, expectedDigest);
}

export function buildSessionCookieOptions(maxAgeSeconds: number, requestUrl?: URL) {
  const isHttps = requestUrl ? requestUrl.protocol === 'https:' : false;
  return {
    path: '/',
    httpOnly: true,
    secure: isHttps || isProductionEnv(),
    sameSite: 'lax' as const,
    maxAge: maxAgeSeconds,
  };
}

export interface AgreementHashInput {
  codigo: string;
  presupuestoDetalle: string;
  presupuestoManoObra: number;
  presupuestoMaterialesEstimado: number;
  firmaMaestroNombre: string;
  firmaClienteNombre: string;
  timestampIso: string;
}

export function computeAgreementHash(input: AgreementHashInput): string {
  const canonical = JSON.stringify({
    codigo: input.codigo,
    firmaClienteNombre: input.firmaClienteNombre.trim(),
    firmaMaestroNombre: input.firmaMaestroNombre.trim(),
    presupuestoDetalle: input.presupuestoDetalle.trim(),
    presupuestoManoObra: input.presupuestoManoObra,
    presupuestoMaterialesEstimado: input.presupuestoMaterialesEstimado,
    timestampIso: input.timestampIso,
  });
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}
