import type { APIRoute } from 'astro';
import {
  PKCE_VERIFIER_COOKIE,
  exchangePkceCode,
  getSupabaseAuthEnv,
  sanitizeRedirectPath,
  setAuthSessionCookies,
  verifyMagicLinkTokenHash,
} from '../../../modules/auth/supabaseAuth.ts';

export const prerender = false;

export const GET: APIRoute = async ({ url, cookies, redirect }) => {
  const env = getSupabaseAuthEnv();
  if (!env) {
    return redirect('/login?error=auth_not_configured');
  }

  const code = url.searchParams.get('code');
  const tokenHash = url.searchParams.get('token_hash');
  const type = url.searchParams.get('type') || 'magiclink';
  const nextParam = url.searchParams.get('next') || cookies.get('ebm_auth_next')?.value;
  const nextPath = sanitizeRedirectPath(nextParam, '/mi-cuenta');

  let tokens: { access_token: string; refresh_token: string; expires_in: number } | null = null;

  if (code) {
    const verifier = cookies.get(PKCE_VERIFIER_COOKIE)?.value;
    if (!verifier) {
      return redirect('/login?error=missing_pkce_verifier');
    }
    tokens = await exchangePkceCode(env, code, verifier);
  } else if (tokenHash) {
    tokens = await verifyMagicLinkTokenHash(env, tokenHash, type);
  }

  cookies.delete(PKCE_VERIFIER_COOKIE, { path: '/' });
  cookies.delete('ebm_auth_next', { path: '/' });

  if (!tokens) {
    return redirect('/login?error=auth_callback_failed');
  }

  setAuthSessionCookies(cookies, tokens);
  return redirect(nextPath);
};
