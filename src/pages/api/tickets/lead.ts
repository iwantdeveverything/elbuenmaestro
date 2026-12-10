import type { APIRoute } from 'astro';
import { getWhatsAppUrl } from '../../../config/site.ts';
import { getAuthenticatedProfile } from '../../../modules/auth/supabaseAuth.ts';
import { validateJsonMutationRequest } from '../../../modules/security/csrf.ts';
import { checkRateLimit, getClientIp } from '../../../modules/security/rateLimit.ts';
import {
  CLIENTE_TICKET_COOKIE,
  buildSessionCookieOptions,
  createClienteTicketSessionToken,
} from '../../../modules/security/session.ts';
import { verifyTurnstileToken } from '../../../modules/security/turnstile.ts';
import { getTicketRepository } from '../../../modules/tickets/infrastructure/repositoryFactory.ts';
import { notifyTicketEventViaWhatsApp } from '../../../modules/whatsapp/ticketNotifier.ts';

export const prerender = false;

const CLIENTE_TICKET_TTL_SECONDS = 60 * 60 * 24 * 3; // 3 days

export const POST: APIRoute = async ({ request, url, cookies, clientAddress }) => {
  const csrf = validateJsonMutationRequest(request, url);
  if (!csrf.ok) {
    return Response.json({ ok: false, error: csrf.error }, { status: csrf.status || 403 });
  }

  const ip = getClientIp(request, clientAddress);
  const limit = checkRateLimit(`tickets:lead:${ip}`, { maxAttempts: 5, windowMs: 15 * 60 * 1000 });
  if (!limit.allowed) {
    return Response.json(
      { ok: false, error: 'Has enviado varias solicitudes. Intenta nuevamente en unos minutos.' },
      {
        status: 429,
        headers: {
          'Retry-After': String(limit.retryAfterSeconds),
          'Cache-Control': 'no-store, max-age=0',
        },
      }
    );
  }

  let body: {
    name?: string;
    phone?: string;
    location?: string;
    description?: string;
    service?: string;
    turnstileToken?: string;
  };

  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ ok: false, error: 'Solicitud JSON inválida.' }, { status: 400 });
  }

  const turnstile = await verifyTurnstileToken(body.turnstileToken, ip);
  if (!turnstile.ok) {
    return Response.json({ ok: false, error: turnstile.error }, { status: 400 });
  }

  const name = (body.name || '').trim();
  const phone = (body.phone || '').trim();
  const location = (body.location || '').trim();
  const description = (body.description || '').trim();
  const service = (body.service || 'Albañilería General').trim().slice(0, 120);

  if (name.length < 2 || name.length > 100) {
    return Response.json({ ok: false, error: 'Ingresa tu nombre completo (2 a 100 caracteres).' }, { status: 400 });
  }
  const phoneDigits = phone.replace(/\D/g, '');
  if (phoneDigits.length < 7 || phoneDigits.length > 15) {
    return Response.json({ ok: false, error: 'Ingresa un teléfono válido de 7 a 15 dígitos.' }, { status: 400 });
  }
  if (location.length < 2 || location.length > 100) {
    return Response.json({ ok: false, error: 'Selecciona la ubicación de tu proyecto.' }, { status: 400 });
  }
  if (description.length < 10 || description.length > 1500) {
    return Response.json(
      { ok: false, error: 'Describe tu proyecto (mínimo 10 caracteres).' },
      { status: 400 }
    );
  }

  // Derive authenticated client identity exclusively from server session (never from req.body)
  const profile = await getAuthenticatedProfile(cookies);

  const repo = getTicketRepository();
  const ticket = await repo.createTicket({
    clienteNombre: name,
    clienteTelefono: phone,
    clienteUserId: profile?.id || null,
    zona: location,
    servicioSolicitado: service,
    requerimientosCliente: description,
  });

  await notifyTicketEventViaWhatsApp(repo, { kind: 'ticket_created', ticket });

  const ticketToken = createClienteTicketSessionToken(ticket.codigo, CLIENTE_TICKET_TTL_SECONDS);
  cookies.set(
    CLIENTE_TICKET_COOKIE,
    ticketToken,
    buildSessionCookieOptions(CLIENTE_TICKET_TTL_SECONDS)
  );

  const whatsappText = `Hola El Buen Maestro, acabo de generar mi solicitud *${ticket.codigo}*.\n*Nombre:* ${name}\n*Ubicación:* ${location}\n*Servicio:* ${service}\n*Detalles:* ${description}`;

  return new Response(
    JSON.stringify({
      ok: true,
      codigo: ticket.codigo,
      trackingUrl: `/ticket/${ticket.codigo}`,
      whatsappUrl: getWhatsAppUrl(whatsappText),
    }),
    {
      status: 201,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store, max-age=0',
      },
    }
  );
};
