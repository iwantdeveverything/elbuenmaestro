import { createHash, randomBytes } from 'node:crypto';
import type { AstroCookies } from 'astro';
import { createClient } from '@supabase/supabase-js';
import { isProductionEnv } from '../security/env.ts';
import {
  ADMIN_SESSION_COOKIE,
  CLIENTE_TICKET_COOKIE,
  MAESTRO_SESSION_COOKIE,
  verifyAdminSessionCookie,
  verifyClienteTicketSessionCookie,
  verifyMaestroSessionCookie,
} from '../security/session.ts';

export const AUTH_ACCESS_COOKIE = 'ebm_auth_access';
export const AUTH_REFRESH_COOKIE = 'ebm_auth_refresh';
export const PKCE_VERIFIER_COOKIE = 'ebm_pkce_verifier';

export type UserRole = 'cliente' | 'maestro' | 'admin';

export interface AuthenticatedProfile {
  id: string;
  email: string;
  fullName: string;
  avatarUrl: string | null;
  phone: string | null;
  role: UserRole;
  maestroId: string | null;
}

export interface SupabaseAuthEnv {
  url: string;
  anonKey: string;
  serviceRoleKey: string;
}

function readEnv(key: string): string {
  const metaVal =
    typeof import.meta !== 'undefined' ? ((import.meta as any).env?.[key] as string | undefined) : undefined;
  return (metaVal || process.env[key] || '').trim();
}

export function getSupabaseAuthEnv(): SupabaseAuthEnv | null {
  const url = readEnv('SUPABASE_URL');
  const anonKey = readEnv('PUBLIC_SUPABASE_ANON_KEY');
  const serviceRoleKey = readEnv('SUPABASE_SERVICE_ROLE_KEY');

  if (!url || !anonKey || url.includes('your-project-id') || anonKey.includes('your-anon')) {
    return null;
  }

  return {
    url: url.replace(/\/+$/, ''),
    anonKey,
    serviceRoleKey,
  };
}

/**
 * Generates a RFC 7636 PKCE verifier and S256 code challenge.
 */
export function generatePkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

/**
 * Prevents open-redirect attacks by permitting only relative paths starting with `/`.
 */
export function sanitizeRedirectPath(rawPath: string | null | undefined, fallback = '/mi-cuenta'): string {
  if (!rawPath || typeof rawPath !== 'string') return fallback;
  const trimmed = rawPath.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
    return fallback;
  }
  return trimmed;
}

export function getAuthCookieOptions(maxAgeSeconds: number) {
  return {
    httpOnly: true,
    secure: isProductionEnv(),
    sameSite: 'lax' as const,
    path: '/',
    maxAge: maxAgeSeconds,
  };
}

export function buildGoogleOAuthUrl(
  supabaseUrl: string,
  redirectTo: string,
  codeChallenge: string
): string {
  const params = new URLSearchParams({
    provider: 'google',
    redirect_to: redirectTo,
    code_challenge: codeChallenge,
    code_challenge_method: 's256',
  });
  return `${supabaseUrl}/auth/v1/authorize?${params.toString()}`;
}

export async function exchangePkceCode(
  env: SupabaseAuthEnv,
  authCode: string,
  codeVerifier: string
): Promise<{ access_token: string; refresh_token: string; expires_in: number } | null> {
  const res = await fetch(`${env.url}/auth/v1/token?grant_type=pkce`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: env.anonKey,
    },
    body: JSON.stringify({
      auth_code: authCode,
      code_verifier: codeVerifier,
    }),
  });

  if (!res.ok) return null;
  const data = (await res.json()) as any;
  if (!data?.access_token || !data?.refresh_token) return null;
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_in: Number(data.expires_in || 3600),
  };
}

export async function verifyMagicLinkTokenHash(
  env: SupabaseAuthEnv,
  tokenHash: string,
  type: string
): Promise<{ access_token: string; refresh_token: string; expires_in: number } | null> {
  const res = await fetch(`${env.url}/auth/v1/verify`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: env.anonKey,
    },
    body: JSON.stringify({
      token_hash: tokenHash,
      type,
    }),
  });

  if (!res.ok) return null;
  const data = (await res.json()) as any;
  if (!data?.access_token || !data?.refresh_token) return null;
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_in: Number(data.expires_in || 3600),
  };
}

export async function sendMagicLinkOtp(
  env: SupabaseAuthEnv,
  email: string,
  emailRedirectTo: string
): Promise<{ ok: boolean; error?: string }> {
  const supabase = createClient(env.url, env.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: {
      emailRedirectTo,
      shouldCreateUser: true,
    },
  });

  if (error) {
    return { ok: false, error: error.message };
  }
  return { ok: true };
}

export function setAuthSessionCookies(
  cookies: AstroCookies,
  tokens: { access_token: string; refresh_token: string; expires_in: number }
): void {
  const accessTtl = Math.min(Math.max(tokens.expires_in || 3600, 300), 60 * 60 * 24);
  cookies.set(AUTH_ACCESS_COOKIE, tokens.access_token, getAuthCookieOptions(accessTtl));
  cookies.set(AUTH_REFRESH_COOKIE, tokens.refresh_token, getAuthCookieOptions(60 * 60 * 24 * 14));
}

export function clearAuthSessionCookies(cookies: AstroCookies): void {
  cookies.delete(AUTH_ACCESS_COOKIE, { path: '/' });
  cookies.delete(AUTH_REFRESH_COOKIE, { path: '/' });
  cookies.delete(PKCE_VERIFIER_COOKIE, { path: '/' });
}

/**
 * Verifies the user's JWT on the server via `supabase.auth.getUser()` and
 * loads the authoritative role from `public.profiles`.
 */
export async function getAuthenticatedProfile(
  cookies: AstroCookies
): Promise<AuthenticatedProfile | null> {
  const env = getSupabaseAuthEnv();
  if (!env) return null;

  const accessToken = cookies.get(AUTH_ACCESS_COOKIE)?.value;
  if (!accessToken) return null;

  const authClient = createClient(env.url, env.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: userData, error: userErr } = await authClient.auth.getUser(accessToken);
  if (userErr || !userData?.user) return null;

  const user = userData.user;
  const dbKey = env.serviceRoleKey || env.anonKey;
  const dbClient = createClient(env.url, dbKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: env.serviceRoleKey
      ? undefined
      : { headers: { Authorization: `Bearer ${accessToken}` } },
  });

  const { data: profile } = await dbClient
    .from('profiles')
    .select('id, email, full_name, avatar_url, phone, role, maestro_id')
    .eq('id', user.id)
    .maybeSingle();

  return {
    id: user.id,
    email: profile?.email || user.email || '',
    fullName:
      profile?.full_name ||
      (user.user_metadata?.full_name as string | undefined) ||
      (user.user_metadata?.name as string | undefined) ||
      '',
    avatarUrl: profile?.avatar_url || (user.user_metadata?.avatar_url as string | undefined) || null,
    phone: profile?.phone || user.phone || null,
    role: (profile?.role as UserRole) || 'cliente',
    maestroId: profile?.maestro_id || null,
  };
}

export async function sendPhoneOtp(
  env: SupabaseAuthEnv,
  phoneE164: string
): Promise<{ ok: boolean; error?: string }> {
  const supabase = createClient(env.url, env.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { error } = await supabase.auth.signInWithOtp({
    phone: phoneE164,
    options: { shouldCreateUser: true },
  });

  if (error) {
    return { ok: false, error: error.message };
  }
  return { ok: true };
}

export async function verifyPhoneOtp(
  env: SupabaseAuthEnv,
  phoneE164: string,
  token: string
): Promise<{ access_token: string; refresh_token: string; expires_in: number; userId: string } | null> {
  const supabase = createClient(env.url, env.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data, error } = await supabase.auth.verifyOtp({
    phone: phoneE164,
    token,
    type: 'sms',
  });

  if (error || !data?.session || !data?.user) {
    return null;
  }

  return {
    access_token: data.session.access_token,
    refresh_token: data.session.refresh_token,
    expires_in: Number(data.session.expires_in || 3600),
    userId: data.user.id,
  };
}

export interface UnifiedActor {
  isAdmin: boolean;
  maestroId: string | null;
  clientUserId: string | null;
  profile: AuthenticatedProfile | null;
  actorNombre: string;
}

/**
 * Resolves authoritative server identity combining verified Supabase JWT (`public.profiles`)
 * and signed role session cookies (`ebm_admin_session`, `ebm_maestro_session`).
 */
export async function resolveUnifiedActor(cookies: AstroCookies): Promise<UnifiedActor> {
  const profile = await getAuthenticatedProfile(cookies);
  const adminCookie = verifyAdminSessionCookie(cookies.get(ADMIN_SESSION_COOKIE)?.value);
  const maestroCookie = verifyMaestroSessionCookie(cookies.get(MAESTRO_SESSION_COOKIE)?.value);

  const isAdmin = Boolean(adminCookie || profile?.role === 'admin');
  const maestroId =
    (profile?.role === 'maestro' ? profile.maestroId : null) || maestroCookie?.maestroId || null;
  const clientUserId = profile?.id ?? null;

  const actorNombre =
    profile?.fullName ||
    (isAdmin ? 'Administrador' : maestroId ? 'Maestro Albañil' : 'Cliente');

  return {
    isAdmin,
    maestroId,
    clientUserId,
    profile,
    actorNombre,
  };
}

export function hasClientTicketAccess(
  cookies: AstroCookies,
  ticket: { codigo: string; clienteUserId?: string | null },
  actor: UnifiedActor
): boolean {
  if (actor.isAdmin) return true;
  if (actor.clientUserId && ticket.clienteUserId && actor.clientUserId === ticket.clienteUserId) {
    return true;
  }
  return Boolean(
    verifyClienteTicketSessionCookie(cookies.get(CLIENTE_TICKET_COOKIE)?.value, ticket.codigo)
  );
}
