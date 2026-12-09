import type { APIRoute } from 'astro';
import { validateJsonMutationRequest } from '../../../../modules/security/csrf.ts';
import { checkRateLimit, getClientIp } from '../../../../modules/security/rateLimit.ts';
import { verifyTurnstileToken } from '../../../../modules/security/turnstile.ts';
import { verifyPinHash } from '../../../../modules/security/pinHash.ts';
import {
  CLIENTE_TICKET_COOKIE,
  MAESTRO_SESSION_COOKIE,
  OTP_TX_COOKIE,
  buildSessionCookieOptions,
  createClienteTicketSessionToken,
  createMaestroSessionToken,
  revokeSessionToken,
  verifyOtpTransactionToken,
} from '../../../../modules/security/session.ts';
import { getTicketRepository } from '../../../../modules/tickets/infrastructure/repositoryFactory.ts';
import type { OtpPurpose } from '../../../../modules/tickets/domain/types.ts';
import { formatE164Mx, phonesMatchMx } from '../../../../modules/whatsapp/phone.ts';
import {
  getSupabaseAuthEnv,
  setAuthSessionCookies,
  verifyPhoneOtp,
} from '../../../../modules/auth/supabaseAuth.ts';

export const prerender = false;

const ALLOWED_PURPOSES = new Set<OtpPurpose>([
  'maestro_login',
  'cliente_verify',
  'unified_login',
]);

function isSupabasePhoneHookEnabled(): boolean {
  const val =
    (typeof import.meta !== 'undefined' &&
      ((import.meta as any).env?.SUPABASE_PHONE_OTP_ENABLED as string | undefined)) ||
    process.env.SUPABASE_PHONE_OTP_ENABLED ||
    '';
  return val.trim().toLowerCase() === 'true';
}

export const POST: APIRoute = async ({ request, cookies, url, clientAddress }) => {
  const csrf = validateJsonMutationRequest(request, url);
  if (!csrf.ok) {
    return Response.json({ ok: false, error: csrf.error }, { status: csrf.status ?? 403 });
  }

  const clientIp = getClientIp(request, clientAddress);
  const ipLimit = checkRateLimit(`wa_otp_ver:ip:${clientIp}`, {
    maxAttempts: 10,
    windowMs: 15 * 60 * 1000,
  });
  if (!ipLimit.allowed) {
    return Response.json(
      { ok: false, error: 'Demasiados intentos de verificación. Espera unos minutos.' },
      { status: 429, headers: { 'Retry-After': String(ipLimit.retryAfterSeconds) } }
    );
  }

  let body: {
    phone?: string;
    code?: string;
    purpose?: string;
    codigo?: string;
    turnstileToken?: string;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ ok: false, error: 'Solicitud JSON inválida.' }, { status: 400 });
  }

  const purpose = (body.purpose || 'unified_login') as OtpPurpose;
  if (!ALLOWED_PURPOSES.has(purpose)) {
    return Response.json({ ok: false, error: 'Propósito OTP inválido.' }, { status: 400 });
  }

  const phoneE164 = formatE164Mx(String(body.phone || ''));
  const otpCode = String(body.code || '').replace(/\D/g, '');
  if (!phoneE164 || otpCode.length !== 6) {
    return Response.json(
      { ok: false, error: 'Ingresa tu número y el código de 6 dígitos recibido en WhatsApp.' },
      { status: 400 }
    );
  }

  // Avoid consuming a single-use Turnstile token twice when step 1 already issued a signed `otp_tx` cookie
  const rawOtpTxCookie = cookies.get(OTP_TX_COOKIE)?.value;
  const hasValidTxProof = Boolean(
    verifyOtpTransactionToken(rawOtpTxCookie, phoneE164, purpose, clientIp)
  );
  if (!hasValidTxProof) {
    const turnstile = await verifyTurnstileToken(body.turnstileToken, clientIp);
    if (!turnstile.ok) {
      return Response.json({ ok: false, error: turnstile.error }, { status: 403 });
    }
  }

  const phoneLimit = checkRateLimit(`wa_otp_ver:phone:${phoneE164}`, {
    maxAttempts: 5,
    windowMs: 15 * 60 * 1000,
  });
  if (!phoneLimit.allowed) {
    return Response.json(
      { ok: false, error: 'Demasiados intentos para este número. Solicita un nuevo código.' },
      { status: 429, headers: { 'Retry-After': String(phoneLimit.retryAfterSeconds) } }
    );
  }

  const repo = getTicketRepository();
  const supabaseEnv = getSupabaseAuthEnv();
  let supabaseUserId: string | null = null;

  if (supabaseEnv && isSupabasePhoneHookEnabled()) {
    const tokens = await verifyPhoneOtp(supabaseEnv, phoneE164, otpCode);
    if (!tokens) {
      return Response.json(
        { ok: false, error: 'Código inválido o expirado. Verifica los 6 dígitos.' },
        { status: 401 }
      );
    }
    setAuthSessionCookies(cookies, tokens);
    supabaseUserId = tokens.userId;
  } else {
    const verification = await repo.verifyAndConsumeOtpChallenge({
      phoneE164,
      purpose,
      otpCode,
      verifyFn: verifyPinHash,
    });
    if (!verification.ok) {
      return Response.json(
        { ok: false, error: verification.error || 'Código inválido o expirado.' },
        { status: 401 }
      );
    }
  }

  if (rawOtpTxCookie) {
    revokeSessionToken(rawOtpTxCookie, 'otp_tx');
    cookies.delete(OTP_TX_COOKIE, { path: '/' });
  }

  if (purpose === 'maestro_login' || purpose === 'unified_login') {
    const maestro = await repo.getMaestroByPhone(phoneE164);
    if (maestro && maestro.activo) {
      if (supabaseUserId) {
        await repo.linkMaestroUser(maestro.id, supabaseUserId, phoneE164);
      }
      const token = createMaestroSessionToken(maestro.id, 60 * 60 * 12);
      cookies.set(MAESTRO_SESSION_COOKIE, token, buildSessionCookieOptions(60 * 60 * 12, url));

      return Response.json({ ok: true, role: 'maestro', maestro, redirectTo: '/maestro' });
    } else if (purpose === 'maestro_login') {
      return Response.json(
        { ok: false, error: 'Tu número no está registrado como maestro activo.' },
        { status: 403 }
      );
    }
  }

  if (purpose === 'cliente_verify') {
    const codigo = String(body.codigo || '').trim().toUpperCase();
    const ticket = codigo ? await repo.getTicketByCodigo(codigo) : null;
    if (!ticket || !phonesMatchMx(ticket.clienteTelefono, phoneE164)) {
      return Response.json(
        { ok: false, error: 'El folio no coincide con el número verificado.' },
        { status: 403 }
      );
    }
    if (supabaseUserId) {
      await repo.linkTicketsToClientUser(phoneE164, supabaseUserId);
    }
    const token = createClienteTicketSessionToken(ticket.codigo, 60 * 60 * 24 * 3);
    cookies.set(CLIENTE_TICKET_COOKIE, token, buildSessionCookieOptions(60 * 60 * 24 * 3, url));
    return Response.json({ ok: true, role: 'cliente', redirectTo: `/ticket/${ticket.codigo}` });
  }

  if (supabaseUserId) {
    await repo.linkTicketsToClientUser(phoneE164, supabaseUserId);
  }

  return Response.json({ ok: true, role: 'cliente', redirectTo: '/mi-cuenta' });
};
