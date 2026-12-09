import type { APIRoute } from 'astro';
import {
  getSupabaseAuthEnv,
  sanitizeRedirectPath,
  sendMagicLinkOtp,
} from '../../../modules/auth/supabaseAuth.ts';
import { validateJsonMutationRequest } from '../../../modules/security/csrf.ts';
import { checkRateLimit, getClientIp } from '../../../modules/security/rateLimit.ts';
import { verifyTurnstileToken } from '../../../modules/security/turnstile.ts';

export const prerender = false;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const POST: APIRoute = async ({ request, url, clientAddress }) => {
  const csrf = validateJsonMutationRequest(request, url);
  if (!csrf.ok) {
    return Response.json({ ok: false, error: csrf.error }, { status: csrf.status || 403 });
  }

  const ip = getClientIp(request, clientAddress);
  const limit = checkRateLimit(`auth:magic:${ip}`, { maxAttempts: 5, windowMs: 15 * 60 * 1000 });
  if (!limit.allowed) {
    return Response.json(
      { ok: false, error: 'Demasiados envíos. Espera unos minutos antes de reintentar.' },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } }
    );
  }

  const env = getSupabaseAuthEnv();
  if (!env) {
    return Response.json(
      { ok: false, error: 'Autenticación Supabase no configurada en este entorno.' },
      { status: 503 }
    );
  }

  let body: { email?: string; turnstileToken?: string; next?: string };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ ok: false, error: 'JSON inválido.' }, { status: 400 });
  }

  const turnstile = await verifyTurnstileToken(body.turnstileToken, ip);
  if (!turnstile.ok) {
    return Response.json({ ok: false, error: turnstile.error }, { status: 400 });
  }

  const email = (body.email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email) || email.length > 254) {
    return Response.json({ ok: false, error: 'Ingresa un correo electrónico válido.' }, { status: 400 });
  }

  const nextPath = sanitizeRedirectPath(body.next, '/mi-cuenta');
  const redirectTo = `${url.origin}/api/auth/callback?next=${encodeURIComponent(nextPath)}`;

  const result = await sendMagicLinkOtp(env, email, redirectTo);
  if (!result.ok) {
    return Response.json(
      { ok: false, error: 'No se pudo enviar el enlace de acceso. Verifica tu correo.' },
      { status: 400 }
    );
  }

  return Response.json({ ok: true });
};
