import type { APIRoute } from 'astro';
import {
  getAdminPassword,
  getTicketRepository,
} from '../../../modules/tickets/infrastructure/repositoryFactory.ts';
import type {
  EvidenciaEtapa,
  HitoEstado,
  MaterialEstado,
  TicketObra,
  TicketRepository,
} from '../../../modules/tickets/domain/types.ts';
import {
  ADMIN_SESSION_COOKIE,
  MAESTRO_SESSION_COOKIE,
  buildSessionCookieOptions,
  computeAgreementHash,
  createAdminSessionToken,
  revokeSessionToken,
  verifyClientAccessToken,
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
import {
  hasClientTicketAccess,
  resolveUnifiedActor,
} from '../../../modules/auth/supabaseAuth.ts';
import {
  getWhatsAppCloudConfig,
  sendWhatsAppInteractiveButtons,
} from '../../../modules/whatsapp/cloudClient.ts';

export const prerender = false;

const ADMIN_TTL_SECONDS = 60 * 60 * 8; // 8 hours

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
    const { clienteTelefono: _redactedPhone, ...rest } = ticket;
    return rest;
  }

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
    const actor = await resolveUnifiedActor(cookies);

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
        return jsonResponse(
          {
            ok: false,
            error:
              'El acceso por PIN de 4 dígitos fue reemplazado por verificación OTP vía WhatsApp.',
          },
          410
        );
      }

      case 'maestro_logout': {
        revokeSessionToken(rawMaestroCookie, 'maestro');
        cookies.delete(MAESTRO_SESSION_COOKIE, { path: '/' });
        return jsonResponse({ ok: true });
      }

      case 'verify_cliente_ticket': {
        return jsonResponse(
          {
            ok: false,
            error:
              'La verificación por últimos 4 dígitos fue reemplazada por código OTP vía WhatsApp.',
          },
          410
        );
      }

      case 'create_maestro': {
        if (!actor.isAdmin) {
          return jsonResponse(
            { ok: false, error: 'No autorizado. Inicie sesión como administrador.' },
            403
          );
        }
        const maestro = await repo.createMaestro({
          nombre: String(body.nombre || ''),
          telefono: String(body.telefono || ''),
          especialidad: String(body.especialidad || ''),
          pin: body.pin ? String(body.pin) : undefined,
        });
        return jsonResponse({ ok: true, maestro });
      }

      case 'create_ticket': {
        if (!actor.isAdmin) {
          return jsonResponse(
            { ok: false, error: 'No autorizado. Inicie sesión como administrador.' },
            403
          );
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
        if (!actor.isAdmin) {
          return jsonResponse(
            { ok: false, error: 'No autorizado. Inicie sesión como administrador.' },
            403
          );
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
        if (!actor.isAdmin && !actor.maestroId) {
          return jsonResponse(
            { ok: false, error: 'No autorizado. Inicie sesión con su acceso de maestro albañil.' },
            403
          );
        }

        const ticketId = String(body.ticketId || '');
        let effectiveMaestroId = String(body.maestroId || '');
        let effectiveMaestroNombre = String(body.firmaMaestroNombre || '').trim();

        if (!actor.isAdmin && actor.maestroId) {
          await assertMaestroTicketOwnership(repo, ticketId, actor.maestroId);
          effectiveMaestroId = actor.maestroId;
          const activeMaestros = await repo.listMaestros();
          const currentMaestro = activeMaestros.find((m) => m.id === actor.maestroId);
          if (!currentMaestro) {
            return jsonResponse(
              { ok: false, error: 'Cuenta de maestro inactiva o no encontrada.' },
              403
            );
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
          ticket: sanitizeTicketForRole(ticket, actor.isAdmin ? 'admin' : 'maestro'),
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

        const hasTokenAccess = verifyClientAccessToken(
          body.clientToken,
          existingTicket.id,
          existingTicket.codigo
        );

        if (!hasClientTicketAccess(cookies, existingTicket, actor) && !hasTokenAccess) {
          return jsonResponse(
            {
              ok: false,
              error:
                'No autorizado para firmar este ticket. Verifique su código OTP vía WhatsApp.',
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
          ticket: sanitizeTicketForRole(ticket, actor.isAdmin ? 'admin' : 'cliente'),
          agreementHash,
        });
      }

      case 'add_evidencia': {
        if (!actor.isAdmin && !actor.maestroId) {
          return jsonResponse(
            { ok: false, error: 'No autorizado. Inicie sesión con su acceso de maestro albañil.' },
            403
          );
        }

        const ticketId = String(body.ticketId || '');
        let autorRol: 'admin' | 'maestro' = 'maestro';
        let autorNombre = String(body.autorNombre || actor.actorNombre || 'Maestro Albañil').trim();

        if (!actor.isAdmin && actor.maestroId) {
          await assertMaestroTicketOwnership(repo, ticketId, actor.maestroId);
          const activeMaestros = await repo.listMaestros();
          const currentMaestro = activeMaestros.find((m) => m.id === actor.maestroId);
          if (!currentMaestro) {
            return jsonResponse(
              { ok: false, error: 'Cuenta de maestro inactiva o no encontrada.' },
              403
            );
          }
          autorRol = 'maestro';
          autorNombre = currentMaestro.nombre;
        } else if (actor.isAdmin && body.autorRol === 'admin') {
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
          return jsonResponse(
            { ok: false, error: 'El porcentaje de avance debe estar entre 0 y 100.' },
            400
          );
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
          ticket: sanitizeTicketForRole(ticket, actor.isAdmin ? 'admin' : 'maestro'),
        });
      }

      case 'add_material': {
        if (!actor.isAdmin && !actor.maestroId) {
          return jsonResponse(
            { ok: false, error: 'No autorizado. Inicie sesión con su acceso de maestro albañil.' },
            403
          );
        }

        const ticketId = String(body.ticketId || '');
        if (!actor.isAdmin && actor.maestroId) {
          await assertMaestroTicketOwnership(repo, ticketId, actor.maestroId);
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
          actorRol: actor.isAdmin ? 'admin' : 'maestro',
          actorNombre: actor.actorNombre,
        });
        return jsonResponse({
          ok: true,
          ticket: sanitizeTicketForRole(ticket, actor.isAdmin ? 'admin' : 'maestro'),
        });
      }

      case 'update_material_estado': {
        if (!actor.isAdmin && !actor.maestroId) {
          return jsonResponse(
            { ok: false, error: 'No autorizado. Inicie sesión con su acceso de maestro albañil.' },
            403
          );
        }

        const materialId = String(body.materialId || '');
        if (!actor.isAdmin && actor.maestroId) {
          const ownedTickets = await repo.listTickets({ maestroId: actor.maestroId });
          const ownsMaterial = ownedTickets.some((t) =>
            t.materiales.some((m) => m.id === materialId)
          );
          if (!ownsMaterial) {
            return jsonResponse(
              { ok: false, error: 'No autorizado para modificar este material.' },
              403
            );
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
          ticket: sanitizeTicketForRole(ticket, actor.isAdmin ? 'admin' : 'maestro'),
        });
      }

      case 'create_hito': {
        if (!actor.isAdmin && !actor.maestroId) {
          return jsonResponse({ ok: false, error: 'No autorizado para crear hitos.' }, 403);
        }
        const ticketId = String(body.ticketId || '');
        if (!actor.isAdmin && actor.maestroId) {
          await assertMaestroTicketOwnership(repo, ticketId, actor.maestroId);
        }

        const ticket = await repo.createHito({
          ticketId,
          titulo: String(body.titulo || ''),
          descripcion: body.descripcion ? String(body.descripcion) : '',
          pesoPorcentaje: Number(body.pesoPorcentaje),
          orden: body.orden ? Number(body.orden) : undefined,
          actorRol: actor.isAdmin ? 'admin' : 'maestro',
          actorNombre: actor.actorNombre,
        });
        return jsonResponse({
          ok: true,
          ticket: sanitizeTicketForRole(ticket, actor.isAdmin ? 'admin' : 'maestro'),
        });
      }

      case 'update_hito_estado': {
        const ticketId = String(body.ticketId || '');
        const hitoId = String(body.hitoId || '');
        const nextEstado = String(body.estado || '') as HitoEstado;
        const existingTicket = await repo.getTicketById(ticketId);
        if (!existingTicket) {
          return jsonResponse({ ok: false, error: 'Ticket no encontrado.' }, 404);
        }

        const hasClientToken = verifyClientAccessToken(
          body.clientToken,
          existingTicket.id,
          existingTicket.codigo
        );
        const isClientAuthorized =
          hasClientTicketAccess(cookies, existingTicket, actor) || hasClientToken;
        const isAssignedMaestro = Boolean(
          actor.maestroId && existingTicket.maestroId === actor.maestroId
        );

        if (!actor.isAdmin && !isAssignedMaestro && !isClientAuthorized) {
          return jsonResponse({ ok: false, error: 'No autorizado para actualizar este hito.' }, 403);
        }

        const effectiveRole: 'admin' | 'maestro' | 'cliente' = actor.isAdmin
          ? 'admin'
          : isAssignedMaestro && (nextEstado === 'en_progreso' || nextEstado === 'enviado_revision')
            ? 'maestro'
            : isClientAuthorized
              ? 'cliente'
              : 'maestro';

        const effectiveName =
          actor.isAdmin
            ? actor.actorNombre || 'Administrador'
            : effectiveRole === 'maestro'
              ? existingTicket.maestro?.nombre || 'Maestro Albañil'
              : existingTicket.clienteNombre;

        const ticket = await repo.updateHitoEstado({
          ticketId: existingTicket.id,
          hitoId,
          estado: nextEstado,
          actorRol: effectiveRole,
          actorNombre: effectiveName,
          actorUserId: actor.clientUserId,
          observaciones: body.observaciones ? String(body.observaciones) : null,
        });

        // When maestro submits a milestone for client review, optionally ping client via WhatsApp interactive buttons
        if (nextEstado === 'enviado_revision') {
          const waConfig = getWhatsAppCloudConfig();
          const targetHito = (ticket.hitos ?? []).find((h) => h.id === hitoId);
          if (waConfig && targetHito && ticket.clienteTelefono) {
            try {
              const sent = await sendWhatsAppInteractiveButtons(waConfig, {
                toPhone: ticket.clienteTelefono,
                headerText: `Folio ${ticket.codigo}`,
                bodyText: `El maestro finalizó el hito "${targetHito.titulo}" (${targetHito.pesoPorcentaje}%). ¿Apruebas este avance?`,
                buttons: [
                  { id: `HITO_APPROVE:${ticket.id}:${targetHito.id}`, title: 'Aprobar Hito' },
                  { id: `HITO_OBSERVE:${ticket.id}:${targetHito.id}`, title: 'Reportar Detalle' },
                ],
              });
              await repo.upsertWhatsAppMessage({
                wamid: sent.messageId,
                ticketId: ticket.id,
                recipientDigits: sent.toDigits,
                direction: 'outbound',
                category: 'utility',
                status: 'sent',
              });
            } catch {
              // Non-blocking: 24h window closed or sandbox limit is handled via webhook telemetry
            }
          }
        }

        return jsonResponse({
          ok: true,
          ticket: sanitizeTicketForRole(
            ticket,
            actor.isAdmin ? 'admin' : effectiveRole
          ),
        });
      }

      case 'propose_cambio': {
        if (!actor.isAdmin && !actor.maestroId) {
          return jsonResponse(
            { ok: false, error: 'No autorizado para proponer órdenes de cambio.' },
            403
          );
        }
        const ticketId = String(body.ticketId || '');
        let solicitadoPorNombre = actor.actorNombre || 'Maestro Albañil';
        if (!actor.isAdmin && actor.maestroId) {
          const owned = await assertMaestroTicketOwnership(repo, ticketId, actor.maestroId);
          solicitadoPorNombre = owned.maestro?.nombre || solicitadoPorNombre;
        }

        const firmaMaestroData =
          body.firmaMaestroData && String(body.firmaMaestroData).trim().length > 0
            ? validateSignatureDataUrl(String(body.firmaMaestroData))
            : null;

        const ticket = await repo.proposeCambio({
          ticketId,
          titulo: String(body.titulo || ''),
          descripcion: String(body.descripcion || ''),
          montoManoObra: Number(body.montoManoObra ?? 0),
          montoMateriales: Number(body.montoMateriales ?? 0),
          diasAdicionales: Number(body.diasAdicionales ?? 0),
          solicitadoPorRol: actor.isAdmin ? 'admin' : 'maestro',
          solicitadoPorNombre,
          firmaMaestroData,
        });

        return jsonResponse({
          ok: true,
          ticket: sanitizeTicketForRole(ticket, actor.isAdmin ? 'admin' : 'maestro'),
        });
      }

      case 'decide_cambio': {
        const ticketId = String(body.ticketId || '');
        const cambioId = String(body.cambioId || '');
        const decision = String(body.decision || '') as 'aprobado' | 'rechazado';
        if (decision !== 'aprobado' && decision !== 'rechazado') {
          return jsonResponse({ ok: false, error: 'Decisión inválida.' }, 400);
        }

        const existingTicket = await repo.getTicketById(ticketId);
        if (!existingTicket) {
          return jsonResponse({ ok: false, error: 'Ticket no encontrado.' }, 404);
        }

        const hasTokenAccess = verifyClientAccessToken(
          body.clientToken,
          existingTicket.id,
          existingTicket.codigo
        );
        if (!hasClientTicketAccess(cookies, existingTicket, actor) && !hasTokenAccess) {
          return jsonResponse(
            { ok: false, error: 'No autorizado para resolver esta orden de cambio.' },
            403
          );
        }

        const firmaClienteData =
          body.firmaClienteData && String(body.firmaClienteData).trim().length > 0
            ? validateSignatureDataUrl(String(body.firmaClienteData))
            : null;

        const ticket = await repo.decideCambio({
          ticketId: existingTicket.id,
          cambioId,
          decision,
          firmaClienteNombre: String(
            body.firmaClienteNombre || existingTicket.clienteNombre || ''
          ),
          firmaClienteData,
          actorUserId: actor.clientUserId,
        });

        return jsonResponse({
          ok: true,
          ticket: sanitizeTicketForRole(ticket, actor.isAdmin ? 'admin' : 'cliente'),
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
