import type { TicketObra, TicketRepository } from '../tickets/domain/types.ts';
import {
  getWhatsAppCloudConfig,
  sendWhatsAppInteractiveButtons,
  sendWhatsAppUtilityTemplate,
} from './cloudClient.ts';

export type TicketNotificationKind =
  | 'ticket_created'
  | 'cita_assigned'
  | 'presupuesto_submitted'
  | 'hito_review'
  | 'cambio_proposed';

function readUtilityTemplateName(): string {
  const val =
    (typeof import.meta !== 'undefined' &&
      ((import.meta as any).env?.WHATSAPP_UTILITY_TEMPLATE as string | undefined)) ||
    process.env.WHATSAPP_UTILITY_TEMPLATE ||
    '';
  return val.trim();
}

/**
 * Dispatches business-initiated WhatsApp Cloud API notifications and persists the resulting `wamid`
 * so inbound `statuses` webhooks track `sent -> delivered -> read -> failed` telemetry.
 * Never throws on unconfigured/window errors so primary ticket mutations stay resilient.
 */
export async function notifyTicketEventViaWhatsApp(
  repo: TicketRepository,
  params: {
    kind: TicketNotificationKind;
    ticket: TicketObra;
    hito?: { id: string; titulo: string; pesoPorcentaje: number };
    cambio?: { folioCambio: string; titulo: string; montoTotal: number };
  }
): Promise<{ sent: boolean; wamid?: string; reason?: string }> {
  const waConfig = getWhatsAppCloudConfig();
  if (!waConfig) {
    return { sent: false, reason: 'whatsapp_not_configured' };
  }

  const utilityTemplate = readUtilityTemplateName();
  const { kind, ticket } = params;

  try {
    if (kind === 'hito_review' && params.hito && ticket.clienteTelefono) {
      const sent = await sendWhatsAppInteractiveButtons(waConfig, {
        toPhone: ticket.clienteTelefono,
        headerText: `Folio ${ticket.codigo}`,
        bodyText: `El maestro finalizó el hito "${params.hito.titulo}" (${params.hito.pesoPorcentaje}%). ¿Apruebas este avance?`,
        buttons: [
          { id: `HITO_APPROVE:${ticket.id}:${params.hito.id}`, title: 'Aprobar Hito' },
          { id: `HITO_OBSERVE:${ticket.id}:${params.hito.id}`, title: 'Reportar Detalle' },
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
      return { sent: true, wamid: sent.messageId };
    }

    if (!utilityTemplate) {
      return { sent: false, reason: 'utility_template_not_configured' };
    }

    let recipientPhone = ticket.clienteTelefono;
    let summaryParam = `Actualización en tu folio ${ticket.codigo}`;

    if (kind === 'ticket_created') {
      recipientPhone = ticket.clienteTelefono;
      summaryParam = `Folio ${ticket.codigo} registrado (${ticket.servicioSolicitado} en ${ticket.zona}).`;
    } else if (kind === 'cita_assigned') {
      if (!ticket.maestro?.telefono) return { sent: false, reason: 'no_maestro_phone' };
      recipientPhone = ticket.maestro.telefono;
      summaryParam = `Nueva obra ${ticket.codigo} en ${ticket.zona}. Cita: ${ticket.citaFecha || 'Por confirmar'}.`;
    } else if (kind === 'presupuesto_submitted') {
      const total =
        (ticket.presupuestoManoObra ?? 0) + (ticket.presupuestoMaterialesEstimado ?? 0);
      recipientPhone = ticket.clienteTelefono;
      summaryParam = `Presupuesto listo para ${ticket.codigo} por $${total} MXN. Revísalo y firma en tu portal.`;
    } else if (kind === 'cambio_proposed' && params.cambio) {
      recipientPhone = ticket.clienteTelefono;
      summaryParam = `Orden de cambio ${params.cambio.folioCambio} (${params.cambio.titulo}) por +$${params.cambio.montoTotal} MXN en ${ticket.codigo}.`;
    }

    if (!recipientPhone) {
      return { sent: false, reason: 'missing_recipient_phone' };
    }

    const sent = await sendWhatsAppUtilityTemplate(waConfig, {
      toPhone: recipientPhone,
      templateName: utilityTemplate,
      bodyParams: [summaryParam],
    });

    await repo.upsertWhatsAppMessage({
      wamid: sent.messageId,
      ticketId: ticket.id,
      recipientDigits: sent.toDigits,
      direction: 'outbound',
      category: 'utility',
      templateName: utilityTemplate,
      status: 'sent',
    });

    return { sent: true, wamid: sent.messageId };
  } catch (err: any) {
    return { sent: false, reason: err?.message || 'dispatch_failed' };
  }
}
