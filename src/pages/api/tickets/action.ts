import type { APIRoute } from 'astro';
import {
  getAdminPassword,
  getTicketRepository,
} from '../../../modules/tickets/infrastructure/repositoryFactory.ts';
import type {
  EvidenciaEtapa,
  MaterialEstado,
  TicketObra,
  TicketRepository,
} from '../../../modules/tickets/domain/types.ts';
import {
  ADMIN_SESSION_COOKIE,
  CLIENTE_TICKET_COOKIE,
  MAESTRO_SESSION_COOKIE,
  buildSessionCookieOptions,
  computeAgreementHash,
  createAdminSessionToken,
  createClienteTicketSessionToken,
  createMaestroSessionToken,
  revokeSessionToken,
  verifyAdminSessionCookie,
  verifyClientAccessToken,
  verifyClienteTicketSessionCookie,
  verifyMaestroSessionCookie,
  verifyPhoneLast4ConstantTime,
  verifySecretConstantTime,
} from '../../../modules/security/session.ts';
import { checkRateLimit, getClientIp } from '../../../modules/security/rateLimit.ts';
import { verifyTurnstileToken } from '../../../modules/security/turnstile.ts';
import { validateJsonMutationRequest } from '../../../modules/security/csrf.ts';
import {
  MAX_EVIDENCE_IMAGE_BYTES,
  validateImageDataUrl,
  validateSignatureDataUrl,
} from '../../../modules/security/uploadValidation.ts';

export const prerender = false;

const ADMIN_TTL_SECONDS = 60 * 60 * 8; // 8 hours
const MAESTRO_TTL_SECONDS = 60 * 60 * 12; // 12 hours
const CLIENTE_TICKET_TTL_SECONDS = 60 * 60 * 24 * 3; // 3 days

function jsonResponse(
  payload: Record<string, unknown>,
  status = 200,
  extraHeaders?: Record<string, string>
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, max-age=0',
      ...extraHeaders,
    },
  });
}

function sanitizeTicketForRole(
  ticket: TicketObra,
  role: 'admin' | 'maestro' | 'cliente'
): Record<string, unknown> {
  if (role === 'admin') {
    return { ...ticket };
  }

  if (role === 'maestro') {
    // Assigned maestro sees operational details, never raw client phone
    const { clienteTelefono: _redactedPhone, ...rest } = ticket;
    return rest;
  }

  // Client view: strip internal phone numbers and internal scheduling notes
  const {
    clienteTelefono: _redactedClientPhone,
    citaNotas: _redactedNotes,
    maestro,
    ...rest
  } = ticket;

  return {
    ...rest,
    maestro: maestro
      ? {
          id: maestro.id,
          nombre: maestro.nombre,
          especialidad: maestro.especialidad,
        }
      : null,
  };
}

async function parseAndUploadImage(
  repo: TicketRepository,
  dataUrl: string,
  filePrefix: string
): Promise<string> {
  const validated = validateImageDataUrl(dataUrl, MAX_EVIDENCE_IMAGE_BYTES);
  return repo.uploadPhoto(
    validated.buffer,
    `${filePrefix}.${validated.extension}`,
    validated.mimeType
  );
}

async function assertMaestroTicketOwnership(
  repo: TicketRepository,
  ticketId: string,
  maestroId: string
): Promise<TicketObra> {
  const ticket = await repo.getTicketById(ticketId);
  if (!ticket || ticket.maestroId !== maestroId) {
    throw new Error('No autorizado para modificar esta obra.');
  }
  return ticket;
}

export const POST: APIRoute = async ({ request, cookies, url, clientAddress }) => {
  const csrf = validateJsonMutationRequest(request, url);
  if (!csrf.ok) {
    return jsonResponse({ ok: false, error: csrf.error }, csrf.status ?? 403);
  }

  const repo = getTicketRepository();
  const clientIp = getClientIp(request, clientAddress);

  try {
    const body = (await request.json()) as Record<string, any>;
    const action = String(body.action || '');

    const rawAdminCookie = cookies.get(ADMIN_SESSION_COOKIE)?.value;
    const rawMaestroCookie = cookies.get(MAESTRO_SESSION_COOKIE)?.value;
    const rawClienteCookie = cookies.get(CLIENTE_TICKET_COOKIE)?.value;

    const adminSession = verifyAdminSessionCookie(rawAdminCookie);
    const maestroSession = verifyMaestroSessionCookie(rawMaestroCookie);

    switch (action) {
      case 'admin_login': {
        const limit = checkRateLimit(`admin_login:${clientIp}`, {
          maxAttempts: 5,
          windowMs: 15 * 60 * 1000,
        });
        if (!limit.allowed) {
          return jsonResponse(
            { ok: false, error: 'Demasiados intentos. Intente nuevamente más tarde.' },
            429,
            { 'Retry-After': String(limit.retryAfterSeconds) }
          );
        }

        const turnstile = await verifyTurnstileToken(body.turnstileToken, clientIp);
        if (!turnstile.ok) {
          return jsonResponse({ ok: false, error: turnstile.error }, 403);
        }

        const password = String(body.password || '').trim();
        if (!verifySecretConstantTime(password, getAdminPassword())) {
          return jsonResponse({ ok: false, error: 'Contraseña de administrador incorrecta.' }, 401);
        }

        const token = createAdminSessionToken(ADMIN_TTL_SECONDS);
        cookies.set(
          ADMIN_SESSION_COOKIE,
          token,
          buildSessionCookieOptions(ADMIN_TTL_SECONDS, url)
        );
        return jsonResponse({ ok: true });
      }

      case 'admin_logout': {
        revokeSessionToken(rawAdminCookie, 'admin');
        cookies.delete(ADMIN_SESSION_COOKIE, { path: '/' });
        return jsonResponse({ ok: true });
      }

      case 'maestro_login': {
        const ipLimit = checkRateLimit(`maestro_login:${clientIp}`, {
          maxAttempts: 5,
          windowMs: 15 * 60 * 1000,
        });
        if (!ipLimit.allowed) {
          return jsonResponse(
            { ok: false, error: 'Demasiados intentos de PIN. Espere unos minutos.' },
            429,
            { 'Retry-After': String(ipLimit.retryAfterSeconds) }
          );
        }

        const globalLimit = checkRateLimit('maestro_login:global', {
          maxAttempts: 20,
          windowMs: 15 * 60 * 1000,
        });
        if (!globalLimit.allowed) {
          return jsonResponse(
            { ok: false, error: 'Servicio temporalmente protegido por exceso de intentos. Reintente en unos minutos.' },
            429,
            { 'Retry-After': String(globalLimit.retryAfterSeconds) }
          );
        }

        const turnstile = await verifyTurnstileToken(body.turnstileToken, clientIp);
        if (!turnstile.ok) {
          return jsonResponse({ ok: false, error: turnstile.error }, 403);
        }

        const pin = String(body.pin || '').trim();
        const maestro = await repo.getMaestroByPin(pin);
        if (!maestro || !maestro.activo) {
          return jsonResponse(
            { ok: false, error: 'PIN de maestro albañil no válido. Verifique sus dígitos.' },
            401
          );
        }

        const token = createMaestroSessionToken(maestro.id, MAESTRO_TTL_SECONDS);
        cookies.set(
          MAESTRO_SESSION_COOKIE,
          token,
          buildSessionCookieOptions(MAESTRO_TTL_SECONDS, url)
        );
        return jsonResponse({ ok: true, maestro });
      }

      case 'maestro_logout': {
        revokeSessionToken(rawMaestroCookie, 'maestro');
        cookies.delete(MAESTRO_SESSION_COOKIE, { path: '/' });
        return jsonResponse({ ok: true });
      }

      case 'verify_cliente_ticket': {
        const limit = checkRateLimit(`verify_cliente:${clientIp}`, {
          maxAttempts: 5,
          windowMs: 15 * 60 * 1000,
        });
        if (!limit.allowed) {
          return jsonResponse(
            { ok: false, error: 'Demasiados intentos de verificación. Intente más tarde.' },
            429,
            { 'Retry-After': String(limit.retryAfterSeconds) }
          );
        }

        const turnstile = await verifyTurnstileToken(body.turnstileToken, clientIp);
        if (!turnstile.ok) {
          return jsonResponse({ ok: false, error: turnstile.error }, 403);
        }

        const codigo = String(body.codigo || '').trim().toUpperCase();
        const ticketLimit = checkRateLimit(`verify_cliente:ticket:${codigo}`, {
          maxAttempts: 10,
          windowMs: 15 * 60 * 1000,
        });
        if (!ticketLimit.allowed) {
          return jsonResponse(
            { ok: false, error: 'Este ticket alcanzó el límite temporal de intentos. Intente más tarde.' },
            429,
            { 'Retry-After': String(ticketLimit.retryAfterSeconds) }
          );
        }

        const phoneLast4 = String(body.phoneLast4 || '').trim();
        const ticket = await repo.getTicketByCodigo(codigo);

        if (!ticket || !verifyPhoneLast4ConstantTime(phoneLast4, ticket.clienteTelefono)) {
          return jsonResponse(
            { ok: false, error: 'Los últimos 4 dígitos del teléfono no coinciden con este ticket.' },
            401
          );
        }

        const token = createClienteTicketSessionToken(ticket.codigo, CLIENTE_TICKET_TTL_SECONDS);
        cookies.set(
          CLIENTE_TICKET_COOKIE,
          token,
          buildSessionCookieOptions(CLIENTE_TICKET_TTL_SECONDS, url)
        );
        return jsonResponse({ ok: true });
      }

      case 'create_maestro': {
        if (!adminSession) {
          return jsonResponse({ ok: false, error: 'No autorizado. Inicie sesión como administrador.' }, 403);
        }
        const maestro = await repo.createMaestro({
          nombre: String(body.nombre || ''),
          telefono: String(body.telefono || ''),
          especialidad: String(body.especialidad || ''),
          pin: String(body.pin || ''),
        });
        return jsonResponse({ ok: true, maestro });
      }

      case 'create_ticket': {
        if (!adminSession) {
          return jsonResponse({ ok: false, error: 'No autorizado. Inicie sesión como administrador.' }, 403);
        }
        const ticket = await repo.createTicket({
          clienteNombre: String(body.clienteNombre || ''),
          clienteTelefono: String(body.clienteTelefono || ''),
          zona: String(body.zona || ''),
          direccionReferencia: String(body.direccionReferencia || ''),
          servicioSolicitado: String(body.servicioSolicitado || ''),
          requerimientosCliente: String(body.requerimientosCliente || ''),
          maestroId: body.maestroId ? String(body.maestroId) : null,
          citaFecha: body.citaFecha ? String(body.citaFecha) : null,
          citaNotas: body.citaNotas ? String(body.citaNotas) : null,
        });
        return jsonResponse({ ok: true, ticket: sanitizeTicketForRole(ticket, 'admin') });
      }

      case 'assign_cita': {
        if (!adminSession) {
          return jsonResponse({ ok: false, error: 'No autorizado. Inicie sesión como administrador.' }, 403);
        }
        const ticket = await repo.assignCita({
          ticketId: String(body.ticketId || ''),
          maestroId: String(body.maestroId || ''),
          citaFecha: String(body.citaFecha || ''),
          citaNotas: body.citaNotas ? String(body.citaNotas) : undefined,
        });
        return jsonResponse({ ok: true, ticket: sanitizeTicketForRole(ticket, 'admin') });
      }

      case 'submit_presupuesto': {
        if (!adminSession && !maestroSession) {
          return jsonResponse(
            { ok: false, error: 'No autorizado. Inicie sesión con su acceso de maestro albañil.' },
            403
          );
        }

        const ticketId = String(body.ticketId || '');
        let effectiveMaestroId = String(body.maestroId || '');
        let effectiveMaestroNombre = String(body.firmaMaestroNombre || '').trim();

        if (!adminSession && maestroSession) {
          await assertMaestroTicketOwnership(repo, ticketId, maestroSession.maestroId);
          effectiveMaestroId = maestroSession.maestroId;
          const activeMaestros = await repo.listMaestros();
          const currentMaestro = activeMaestros.find((m) => m.id === maestroSession.maestroId);
          if (!currentMaestro) {
            return jsonResponse({ ok: false, error: 'Cuenta de maestro inactiva o no encontrada.' }, 403);
          }
          effectiveMaestroNombre = currentMaestro.nombre;
        }

        const validatedSig = validateSignatureDataUrl(String(body.firmaMaestroData || ''));
        const fotoUrl = await parseAndUploadImage(
          repo,
          String(body.evidenciaFotoDataUrl || ''),
          `visita-${ticketId}`
        );

        const ticket = await repo.submitPresupuesto({
          ticketId,
          maestroId: effectiveMaestroId,
          presupuestoDetalle: String(body.presupuestoDetalle || ''),
          presupuestoManoObra: Number(body.presupuestoManoObra),
          presupuestoMaterialesEstimado: Number(body.presupuestoMaterialesEstimado),
          presupuestoDiasEstimados: Number(body.presupuestoDiasEstimados),
          evidenciaFotoUrl: fotoUrl,
          evidenciaDescripcion: String(body.evidenciaDescripcion || ''),
          firmaMaestroData: validatedSig,
          firmaMaestroNombre: effectiveMaestroNombre || 'Maestro Albañil',
        });
        return jsonResponse({
          ok: true,
          ticket: sanitizeTicketForRole(ticket, adminSession ? 'admin' : 'maestro'),
        });
      }

      case 'sign_cliente': {
        const limit = checkRateLimit(`sign_cliente:${clientIp}`, {
          maxAttempts: 10,
          windowMs: 10 * 60 * 1000,
        });
        if (!limit.allowed) {
          return jsonResponse(
            { ok: false, error: 'Demasiadas solicitudes de firma. Intente más tarde.' },
            429,
            { 'Retry-After': String(limit.retryAfterSeconds) }
          );
        }

        const turnstile = await verifyTurnstileToken(body.turnstileToken, clientIp);
        if (!turnstile.ok) {
          return jsonResponse({ ok: false, error: turnstile.error }, 403);
        }

        const codigo = String(body.codigo || '').trim().toUpperCase();
        const existingTicket = await repo.getTicketByCodigo(codigo);
        if (!existingTicket) {
          return jsonResponse({ ok: false, error: 'Ticket no encontrado.' }, 404);
        }

        const hasCookieAccess = Boolean(
          verifyClienteTicketSessionCookie(rawClienteCookie, existingTicket.codigo)
        );
        const hasTokenAccess = verifyClientAccessToken(
          body.clientToken,
          existingTicket.id,
          existingTicket.codigo
        );

        if (!adminSession && !hasCookieAccess && !hasTokenAccess) {
          return jsonResponse(
            {
              ok: false,
              error: 'No autorizado para firmar este ticket. Verifique primero los últimos 4 dígitos de su teléfono.',
            },
            403
          );
        }

        const validatedSig = validateSignatureDataUrl(String(body.firmaClienteData || ''));

        const ticket = await repo.signClientePresupuesto({
          codigo: existingTicket.codigo,
          firmaClienteNombre: String(body.firmaClienteNombre || ''),
          firmaClienteData: validatedSig,
        });

        const agreementHash = computeAgreementHash({
          codigo: ticket.codigo,
          presupuestoDetalle: ticket.presupuestoDetalle || '',
          presupuestoManoObra: ticket.presupuestoManoObra ?? 0,
          presupuestoMaterialesEstimado: ticket.presupuestoMaterialesEstimado ?? 0,
          firmaMaestroNombre: ticket.firmaMaestroNombre || '',
          firmaClienteNombre: ticket.firmaClienteNombre || '',
          timestampIso: ticket.firmaClienteFecha || new Date().toISOString(),
        });

        return jsonResponse({
          ok: true,
          ticket: sanitizeTicketForRole(ticket, adminSession ? 'admin' : 'cliente'),
          agreementHash,
        });
      }

      case 'add_evidencia': {
        if (!adminSession && !maestroSession) {
          return jsonResponse(
            { ok: false, error: 'No autorizado. Inicie sesión con su acceso de maestro albañil.' },
            403
          );
        }

        const ticketId = String(body.ticketId || '');
        let autorRol: 'admin' | 'maestro' = 'maestro';
        let autorNombre = String(body.autorNombre || 'Maestro Albañil').trim();

        if (!adminSession && maestroSession) {
          await assertMaestroTicketOwnership(repo, ticketId, maestroSession.maestroId);
          const activeMaestros = await repo.listMaestros();
          const currentMaestro = activeMaestros.find((m) => m.id === maestroSession.maestroId);
          if (!currentMaestro) {
            return jsonResponse({ ok: false, error: 'Cuenta de maestro inactiva o no encontrada.' }, 403);
          }
          autorRol = 'maestro';
          autorNombre = currentMaestro.nombre;
        } else if (adminSession && body.autorRol === 'admin') {
          autorRol = 'admin';
          autorNombre = autorNombre || 'Administrador';
        }

        const fotoUrl = await parseAndUploadImage(
          repo,
          String(body.fotoDataUrl || ''),
          `avance-${ticketId}`
        );

        const porcentajeAvance = Number(body.porcentajeAvance ?? 0);
        if (!Number.isFinite(porcentajeAvance) || porcentajeAvance < 0 || porcentajeAvance > 100) {
          return jsonResponse({ ok: false, error: 'El porcentaje de avance debe estar entre 0 y 100.' }, 400);
        }
        const etapa: EvidenciaEtapa = porcentajeAvance >= 100 ? 'cierre_obra' : 'avance_obra';

        const ticket = await repo.addEvidenciaAvance({
          ticketId,
          autorRol,
          autorNombre,
          etapa,
          descripcion: String(body.descripcion || ''),
          fotoUrl,
          porcentajeAvance,
        });
        return jsonResponse({
          ok: true,
          ticket: sanitizeTicketForRole(ticket, adminSession ? 'admin' : 'maestro'),
        });
      }

      case 'add_material': {
        if (!adminSession && !maestroSession) {
          return jsonResponse(
            { ok: false, error: 'No autorizado. Inicie sesión con su acceso de maestro albañil.' },
            403
          );
        }

        const ticketId = String(body.ticketId || '');
        if (!adminSession && maestroSession) {
          await assertMaestroTicketOwnership(repo, ticketId, maestroSession.maestroId);
        }

        let comprobanteUrl: string | null = null;
        if (body.comprobanteDataUrl && String(body.comprobanteDataUrl).trim().length > 0) {
          comprobanteUrl = await parseAndUploadImage(
            repo,
            String(body.comprobanteDataUrl),
            `material-${ticketId}`
          );
        }

        const costoEstimado = Number(body.costoEstimado);
        const costoReal =
          body.costoReal !== undefined && body.costoReal !== null && body.costoReal !== ''
            ? Number(body.costoReal)
            : null;

        const ticket = await repo.addMaterial({
          ticketId,
          concepto: String(body.concepto || ''),
          cantidad: String(body.cantidad || ''),
          costoEstimado,
          costoReal,
          estado: String(body.estado || 'pendiente_compra') as MaterialEstado,
          comprobanteUrl,
          notas: body.notas ? String(body.notas) : null,
        });
        return jsonResponse({
          ok: true,
          ticket: sanitizeTicketForRole(ticket, adminSession ? 'admin' : 'maestro'),
        });
      }

      case 'update_material_estado': {
        if (!adminSession && !maestroSession) {
          return jsonResponse(
            { ok: false, error: 'No autorizado. Inicie sesión con su acceso de maestro albañil.' },
            403
          );
        }

        const materialId = String(body.materialId || '');
        if (!adminSession && maestroSession) {
          const ownedTickets = await repo.listTickets({ maestroId: maestroSession.maestroId });
          const ownsMaterial = ownedTickets.some((t) =>
            t.materiales.some((m) => m.id === materialId)
          );
          if (!ownsMaterial) {
            return jsonResponse({ ok: false, error: 'No autorizado para modificar este material.' }, 403);
          }
        }

        const costoReal =
          body.costoReal !== undefined && body.costoReal !== null && body.costoReal !== ''
            ? Number(body.costoReal)
            : null;

        const ticket = await repo.updateMaterialEstado(
          materialId,
          String(body.estado || 'comprado') as MaterialEstado,
          costoReal
        );
        return jsonResponse({
          ok: true,
          ticket: sanitizeTicketForRole(ticket, adminSession ? 'admin' : 'maestro'),
        });
      }

      default:
        return jsonResponse({ ok: false, error: `Acción desconocida: ${action}` }, 400);
    }
  } catch (err: any) {
    const message = err?.message || 'Error inesperado al procesar la solicitud.';
    const status = message.includes('No autorizado') ? 403 : 400;
    return jsonResponse({ ok: false, error: message }, status);
  }
};
