import type { APIRoute } from 'astro';
import {
  PKCE_VERIFIER_COOKIE,
  buildGoogleOAuthUrl,
  generatePkcePair,
  getAuthCookieOptions,
  getSupabaseAuthEnv,
  sanitizeRedirectPath,
} from '../../../modules/auth/supabaseAuth.ts';
import { checkRateLimit, getClientIp } from '../../../modules/security/rateLimit.ts';

export const prerender = false;

export const GET: APIRoute = async ({ request, url, cookies, redirect, clientAddress }) => {
  const ip = getClientIp(request, clientAddress);
  const limit = checkRateLimit(`auth:google:${ip}`, { maxAttempts: 15, windowMs: 15 * 60 * 1000 });
  if (!limit.allowed) {
    return new Response('Demasiados intentos de inicio de sesión. Intenta en unos minutos.', {
      status: 429,
      headers: { 'Retry-After': String(limit.retryAfterSeconds) },
    });
  }

  const env = getSupabaseAuthEnv();
  if (!env) {
    return redirect('/login?error=auth_not_configured');
  }

  const nextPath = sanitizeRedirectPath(url.searchParams.get('next'), '/mi-cuenta');
  const { verifier, challenge } = generatePkcePair();

  cookies.set(PKCE_VERIFIER_COOKIE, verifier, getAuthCookieOptions(600));
  cookies.set('ebm_auth_next', nextPath, getAuthCookieOptions(600));

  const callbackUrl = `${url.origin}/api/auth/callback`;
  const authorizeUrl = buildGoogleOAuthUrl(env.url, callbackUrl, challenge);

  return redirect(authorizeUrl);
};
