import {
  downloadAndVerifyWhatsAppMedia,
  getMetaAppSecret,
  getWhatsAppCloudConfig,
  markAsReadWithTyping,
  sendWhatsAppTextMessage,
  sendWhatsAppUtilityTemplate,
} from './cloudClient.ts';
import { verifyMetaWebhookSignature } from './webhookSecurity.ts';
import { parseMetaWebhookPayload } from './webhookRouter.ts';
import { phonesMatchMx } from './phone.ts';
import {
  MAX_EVIDENCE_IMAGE_BYTES,
  validateImageBuffer,
} from '../security/uploadValidation.ts';
import type { TicketRepository } from '../tickets/domain/types.ts';

function readUtilityFallbackTemplate(): string {
  const val =
    (typeof import.meta !== 'undefined' &&
      ((import.meta as any).env?.WHATSAPP_UTILITY_TEMPLATE as string | undefined)) ||
    process.env.WHATSAPP_UTILITY_TEMPLATE ||
    '';
  return val.trim();
}

/**
 * Schedules heavy async webhook tasks with Vercel `waitUntil` when available so Meta receives `200`
 * immediately, or awaits inline in local/test runtimes for deterministic completion.
 */
async function scheduleWebhookWork(
  work: Promise<void>,
  localsWaitUntil?: (promise: Promise<unknown>) => void
): Promise<void> {
  const globalCtxWaitUntil = (globalThis as any)[Symbol.for('@vercel/request-context')]
    ?.get?.()
    ?.waitUntil as ((promise: Promise<unknown>) => void) | undefined;
  const waitUntilFn = localsWaitUntil || globalCtxWaitUntil;

  if (typeof waitUntilFn === 'function') {
    waitUntilFn(work);
    return;
  }

  await work;
}

export async function processMetaWebhookPost(params: {
  request: Request;
  repo: TicketRepository;
  localsWaitUntil?: (promise: Promise<unknown>) => void;
}): Promise<Response> {
  const appSecret = getMetaAppSecret();
  if (!appSecret) {
    return new Response('Webhook secret not configured', { status: 503 });
  }

  const rawBody = await params.request.text();
  const signature = params.request.headers.get('x-hub-signature-256');
  if (!verifyMetaWebhookSignature(appSecret, rawBody, signature)) {
    return new Response('Invalid signature', { status: 403 });
  }

  const waConfig = getWhatsAppCloudConfig();

  let jsonPayload: Record<string, any>;
  try {
    jsonPayload = JSON.parse(rawBody) as Record<string, any>;
  } catch {
    return new Response('Invalid JSON', { status: 400 });
  }

  const { repo } = params;
  const batch = parseMetaWebhookPayload(jsonPayload);

  const workPromise = (async () => {
    // 1. Outbound delivery statuses (`sent` -> `delivered` -> `read` -> `failed`)
    for (const st of batch.statuses) {
      const claimed = await repo.tryClaimWebhookEvent(st.dedupeKey, `status:${st.status}`);
      if (!claimed) continue;

      await repo.upsertWhatsAppMessage({
        wamid: st.wamid,
        recipientDigits: st.recipientDigits,
        direction: 'outbound',
        status: st.status,
        errorCode: st.errorCode ?? null,
        errorMessage: st.errorMessage ?? null,
        pricingCategory: st.pricingCategory ?? null,
      });

      // Automatic `131047` (24h service window closed) fallback to approved utility template
      if (st.status === 'failed' && st.errorCode === 131047 && waConfig) {
        const utilityTemplate = readUtilityFallbackTemplate();
        if (utilityTemplate) {
          try {
            const fallback = await sendWhatsAppUtilityTemplate(waConfig, {
              toPhone: st.recipientDigits,
              templateName: utilityTemplate,
              bodyParams: ['Actualización disponible en tu Pasaporte de Obra El Buen Maestro'],
            });
            await repo.upsertWhatsAppMessage({
              wamid: fallback.messageId,
              recipientDigits: fallback.toDigits,
              direction: 'outbound',
              category: 'utility',
              templateName: utilityTemplate,
              status: 'sent',
            });
          } catch {
            // Do not fail webhook processing on fallback dispatch error
          }
        }
      }
    }

    // 2. Inbound messages: media evidence ingestion, 1-tap interactive replies & WhatsApp Flows
    for (const msg of batch.messages) {
      const claimed = await repo.tryClaimWebhookEvent(msg.dedupeKey, `msg:${msg.type}`);
      if (!claimed) continue;

      await repo.upsertWhatsAppMessage({
        wamid: msg.wamid,
        recipientDigits: msg.fromDigits,
        direction: 'inbound',
        category: 'service',
        status: 'received',
      });

      if (waConfig) {
        await markAsReadWithTyping(waConfig, msg.wamid).catch(() => {});
      }

      // 2a. Interactive 1-tap approvals & WhatsApp Flows (`nfm_reply`)
      if (msg.buttonReplyId || msg.listReplyId || msg.flowResponse) {
        const actionToken = msg.buttonReplyId || msg.listReplyId || '';
        const [verb, ticketId, itemId] = actionToken.split(':');

        if ((verb === 'HITO_APPROVE' || verb === 'HITO_OBSERVE') && ticketId && itemId) {
          const ticket = await repo.getTicketById(ticketId);
          if (ticket && phonesMatchMx(ticket.clienteTelefono, msg.fromDigits)) {
            const nextEstado = verb === 'HITO_APPROVE' ? 'aprobado' : 'observado';
            await repo
              .updateHitoEstado({
                ticketId: ticket.id,
                hitoId: itemId,
                estado: nextEstado,
                actorRol: 'whatsapp_webhook',
                actorNombre: `${ticket.clienteNombre} (WhatsApp)`,
                observaciones:
                  verb === 'HITO_APPROVE'
                    ? 'Aprobado vía botón interactivo de WhatsApp.'
                    : 'Observación reportada vía WhatsApp.',
              })
              .catch(() => {});
            if (waConfig) {
              await sendWhatsAppTextMessage(
                waConfig,
                msg.fromDigits,
                `Recibido (${ticket.codigo}): hito actualizado a ${nextEstado}.`
              ).catch(() => {});
            }
          }
        } else if (msg.flowResponse) {
          const folio = String(msg.flowResponse.ticket || msg.flowResponse.codigo || '').trim();
          const ticket = folio ? await repo.getTicketByCodigo(folio) : null;
          if (
            ticket &&
            (phonesMatchMx(ticket.clienteTelefono, msg.fromDigits) ||
              (ticket.maestro && phonesMatchMx(ticket.maestro.telefono, msg.fromDigits)))
          ) {
            await repo.appendTicketEvent({
              ticketId: ticket.id,
              actorRol: 'whatsapp_webhook',
              actorNombre: msg.contactName || `WhatsApp ${msg.fromDigits.slice(-4)}`,
              eventType: 'whatsapp.flow_submitted',
              summary: `Formulario WhatsApp Flow recibido para ${ticket.codigo}.`,
              payload: msg.flowResponse,
            });
          }
        }
        continue;
      }

      // 2b. Inbound image evidence from an active Maestro -> verified SHA-256 -> Storage
      if (msg.type === 'image' && msg.mediaId && waConfig) {
        const maestro = await repo.getMaestroByPhone(msg.fromDigits);
        if (!maestro) continue;

        const maestroTickets = await repo.listTickets({ maestroId: maestro.id });
        const folioMatch = msg.caption?.match(/EBM-\d{4}-[A-Z0-9]+/i)?.[0]?.toUpperCase();
        const targetTicket =
          (folioMatch ? maestroTickets.find((t) => t.codigo.toUpperCase() === folioMatch) : null) ||
          maestroTickets.find((t) => t.estado === 'en_obra' || t.estado === 'presupuesto_firmado');

        if (!targetTicket) {
          await sendWhatsAppTextMessage(
            waConfig,
            msg.fromDigits,
            'No encontramos una obra en ejecución asignada para adjuntar esta foto. Indica el folio EBM-XXXX en el pie de foto.'
          ).catch(() => {});
          continue;
        }

        try {
          const { buffer, mimeType } = await downloadAndVerifyWhatsAppMedia(waConfig, {
            mediaId: msg.mediaId,
            expectedSha256: msg.mediaSha256,
            maxBytes: MAX_EVIDENCE_IMAGE_BYTES,
          });
          const validated = validateImageBuffer(buffer, mimeType, MAX_EVIDENCE_IMAGE_BYTES);
          const fotoUrl = await repo.uploadPhoto(
            validated.buffer,
            `wa-${targetTicket.id}.${validated.extension}`,
            validated.mimeType
          );

          const updated = await repo.addEvidenciaAvance({
            ticketId: targetTicket.id,
            autorRol: 'maestro',
            autorNombre: `${maestro.nombre} (WhatsApp)`,
            etapa: targetTicket.porcentajeAvance >= 100 ? 'cierre_obra' : 'avance_obra',
            descripcion:
              msg.caption?.trim() ||
              'Evidencia fotográfica enviada directamente desde obra vía WhatsApp.',
            fotoUrl,
            porcentajeAvance: targetTicket.porcentajeAvance,
          });

          await sendWhatsAppTextMessage(
            waConfig,
            msg.fromDigits,
            `Foto guardada en ${updated.codigo} (avance actual: ${updated.porcentajeAvance}%).`
          ).catch(() => {});
        } catch {
          await sendWhatsAppTextMessage(
            waConfig,
            msg.fromDigits,
            'No pudimos procesar la imagen (verifica formato JPG/PNG/WebP menor a 5 MB).'
          ).catch(() => {});
        }
      }
    }

    // 3. Template governance & account alerts
    for (const tpl of batch.templateStatuses) {
      await repo.tryClaimWebhookEvent(tpl.dedupeKey, `template:${tpl.status}`);
    }
    for (const alert of batch.accountAlerts) {
      await repo.tryClaimWebhookEvent(alert.dedupeKey, alert.rawType);
    }
  })();

  await scheduleWebhookWork(workPromise, params.localsWaitUntil);
  return new Response('EVENT_RECEIVED', { status: 200 });
}
