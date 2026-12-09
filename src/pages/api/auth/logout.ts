import type { APIRoute } from 'astro';
import { clearAuthSessionCookies } from '../../../modules/auth/supabaseAuth.ts';
import { validateJsonMutationRequest } from '../../../modules/security/csrf.ts';

export const prerender = false;

export const POST: APIRoute = async ({ request, url, cookies }) => {
  const csrf = validateJsonMutationRequest(request, url);
  if (!csrf.ok) {
    return Response.json({ ok: false, error: csrf.error }, { status: csrf.status || 403 });
  }

  clearAuthSessionCookies(cookies);
  return Response.json({ ok: true, redirectTo: '/login' });
};
