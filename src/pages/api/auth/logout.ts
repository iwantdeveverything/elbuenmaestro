import type { APIRoute } from 'astro';
import { clearAuthSessionCookies } from '../../../modules/auth/supabaseAuth.ts';
import { validateJsonMutationRequest } from '../../../modules/security/csrf.ts';
import {
  ADMIN_SESSION_COOKIE,
  CLIENTE_TICKET_COOKIE,
  MAESTRO_SESSION_COOKIE,
  revokeSessionToken,
} from '../../../modules/security/session.ts';

export const prerender = false;

export const POST: APIRoute = async ({ request, url, cookies }) => {
  const csrf = validateJsonMutationRequest(request, url);
  if (!csrf.ok) {
    return Response.json({ ok: false, error: csrf.error }, { status: csrf.status || 403 });
  }

  revokeSessionToken(cookies.get(ADMIN_SESSION_COOKIE)?.value, 'admin');
  revokeSessionToken(cookies.get(MAESTRO_SESSION_COOKIE)?.value, 'maestro');
  revokeSessionToken(cookies.get(CLIENTE_TICKET_COOKIE)?.value, 'cliente_ticket');

  cookies.delete(ADMIN_SESSION_COOKIE, { path: '/' });
  cookies.delete(MAESTRO_SESSION_COOKIE, { path: '/' });
  cookies.delete(CLIENTE_TICKET_COOKIE, { path: '/' });
  clearAuthSessionCookies(cookies);

  return Response.json({ ok: true, redirectTo: '/login' });
};
