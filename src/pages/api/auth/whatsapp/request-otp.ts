import { randomInt } from 'node:crypto';
import type { APIRoute } from 'astro';
import { validateJsonMutationRequest } from '../../../../modules/security/csrf.ts';
import { checkRateLimit, getClientIp } from '../../../../modules/security/rateLimit.ts';
import { verifyTurnstileToken } from '../../../../modules/security/turnstile.ts';
import { hashPin } from '../../../../modules/security/pinHash.ts';
import {
  OTP_TX_COOKIE,
  buildSessionCookieOptions,
  createOtpTransactionToken,
} from '../../../../modules/security/session.ts';
import { getTicketRepository } from '../../../../modules/tickets/infrastructure/repositoryFactory.ts';
import type { OtpPurpose } from '../../../../modules/tickets/domain/types.ts';
import {
  formatE164Mx,
  maskPhoneForDisplay,
  phonesMatchMx,
} from '../../../../modules/whatsapp/phone.ts';
import {
  getWhatsAppCloudConfig,
  sendWhatsAppAuthOtpTemplate,
} from '../../../../modules/whatsapp/cloudClient.ts';
import { getSupabaseAuthEnv, sendPhoneOtp } from '../../../../modules/auth/supabaseAuth.ts';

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
  const ipLimit = checkRateLimit(`wa_otp_req:ip:${clientIp}`, {
    maxAttempts: 5,
    windowMs: 15 * 60 * 1000,
  });
  if (!ipLimit.allowed) {
    return Response.json(
      { ok: false, error: 'Demasiados envíos. Espera unos minutos antes de reintentar.' },
      { status: 429, headers: { 'Retry-After': String(ipLimit.retryAfterSeconds) } }
    );
  }

  let body: {
    phone?: string;
    purpose?: string;
    codigo?: string;
    turnstileToken?: string;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ ok: false, error: 'Solicitud JSON inválida.' }, { status: 400 });
  }

  const turnstile = await verifyTurnstileToken(body.turnstileToken, clientIp);
  if (!turnstile.ok) {
    return Response.json({ ok: false, error: turnstile.error }, { status: 403 });
  }

  const purpose = (body.purpose || 'unified_login') as OtpPurpose;
  if (!ALLOWED_PURPOSES.has(purpose)) {
    return Response.json({ ok: false, error: 'Propósito OTP no permitido.' }, { status: 400 });
  }

  const phoneE164 = formatE164Mx(String(body.phone || ''));
  if (!phoneE164 || phoneE164.length < 11) {
    return Response.json(
      { ok: false, error: 'Ingresa un número de WhatsApp válido de 10 dígitos.' },
      { status: 400 }
    );
  }

  const phoneLimit = checkRateLimit(`wa_otp_req:phone:${phoneE164}`, {
    maxAttempts: 3,
    windowMs: 10 * 60 * 1000,
  });
  if (!phoneLimit.allowed) {
    return Response.json(
      { ok: false, error: 'Límite de códigos alcanzado para este número. Intenta en unos minutos.' },
      { status: 429, headers: { 'Retry-After': String(phoneLimit.retryAfterSeconds) } }
    );
  }

  const repo = getTicketRepository();

  const txToken = createOtpTransactionToken(phoneE164, purpose, clientIp, 300);

  if (purpose === 'maestro_login') {
    const maestro = await repo.getMaestroByPhone(phoneE164);
    if (!maestro || !maestro.activo) {
      // Anti-enumeration response while avoiding unnecessary Meta template spend
      cookies.set(OTP_TX_COOKIE, txToken, buildSessionCookieOptions(300, url));
      return Response.json({
        ok: true,
        maskedPhone: maskPhoneForDisplay(phoneE164),
        message: 'Si tu número está activo en la cartera de maestros, recibirás un código por WhatsApp.',
      });
    }
  }

  if (purpose === 'cliente_verify') {
    const codigo = String(body.codigo || '').trim().toUpperCase();
    const ticket = codigo ? await repo.getTicketByCodigo(codigo) : null;
    if (!ticket || !phonesMatchMx(ticket.clienteTelefono, phoneE164)) {
      return Response.json(
        { ok: false, error: 'El número de WhatsApp no coincide con el titular de este folio.' },
        { status: 401 }
      );
    }
  }

  const supabaseEnv = getSupabaseAuthEnv();
  if (supabaseEnv && isSupabasePhoneHookEnabled()) {
    const res = await sendPhoneOtp(supabaseEnv, phoneE164);
    if (!res.ok) {
      return Response.json(
        { ok: false, error: 'No fue posible enviar el código por WhatsApp en este momento.' },
        { status: 502 }
      );
    }
    cookies.set(OTP_TX_COOKIE, txToken, buildSessionCookieOptions(300, url));
    return Response.json({
      ok: true,
      mode: 'supabase_hook',
      maskedPhone: maskPhoneForDisplay(phoneE164),
    });
  }

  const waConfig = getWhatsAppCloudConfig();
  if (!waConfig) {
    return Response.json(
      {
        ok: false,
        error:
          'Meta WhatsApp Cloud API aún no está configurado en el servidor (WHATSAPP_ACCESS_TOKEN / WHATSAPP_PHONE_NUMBER_ID).',
      },
      { status: 503 }
    );
  }

  const otpCode = String(randomInt(100000, 1000000));
  const otpHash = hashPin(otpCode);
  const expiresAtIso = new Date(Date.now() + 5 * 60 * 1000).toISOString();

  await repo.createOtpChallenge({
    phoneE164,
    purpose,
    otpHash,
    expiresAtIso,
  });

  try {
    const { messageId, toDigits } = await sendWhatsAppAuthOtpTemplate(waConfig, {
      toPhone: phoneE164,
      otpCode,
    });

    await repo.upsertWhatsAppMessage({
      wamid: messageId,
      recipientDigits: toDigits,
      direction: 'outbound',
      category: 'authentication',
      templateName: waConfig.otpTemplateName,
      status: 'sent',
    });

    cookies.set(OTP_TX_COOKIE, txToken, buildSessionCookieOptions(300, url));
    return Response.json({
      ok: true,
      mode: 'meta_direct',
      maskedPhone: maskPhoneForDisplay(phoneE164),
    });
  } catch (err: any) {
    return Response.json(
      { ok: false, error: err?.message || 'Error al despachar el código por Meta WhatsApp Cloud API.' },
      { status: 502 }
    );
  }
};
