import { normalizeMxWhatsAppDigits } from './phone.ts';

export type WhatsAppMessageDeliveryStatus = 'sent' | 'delivered' | 'read' | 'failed';

export interface ParsedStatusEvent {
  dedupeKey: string;
  wamid: string;
  recipientDigits: string;
  status: WhatsAppMessageDeliveryStatus;
  timestamp: string;
  pricingCategory?: string;
  errorCode?: number;
  errorMessage?: string;
}

export interface ParsedInboundMessage {
  dedupeKey: string;
  wamid: string;
  fromDigits: string;
  contactName?: string;
  type: string;
  textBody?: string;
  buttonReplyId?: string;
  buttonReplyTitle?: string;
  listReplyId?: string;
  listReplyTitle?: string;
  flowResponse?: Record<string, unknown>;
  mediaId?: string;
  mediaSha256?: string;
  mediaMimeType?: string;
  caption?: string;
}

export interface ParsedTemplateStatusEvent {
  dedupeKey: string;
  templateId: string;
  templateName: string;
  language: string;
  status: string;
  reason?: string | null;
}

export interface ParsedAccountAlertEvent {
  dedupeKey: string;
  rawType: string;
  payload: Record<string, unknown>;
}

export interface ParsedMetaWebhookBatch {
  statuses: ParsedStatusEvent[];
  messages: ParsedInboundMessage[];
  templateStatuses: ParsedTemplateStatusEvent[];
  accountAlerts: ParsedAccountAlertEvent[];
}

export function parseMetaWebhookPayload(payload: Record<string, any>): ParsedMetaWebhookBatch {
  const batch: ParsedMetaWebhookBatch = {
    statuses: [],
    messages: [],
    templateStatuses: [],
    accountAlerts: [],
  };

  if (payload?.object !== 'whatsapp_business_account') {
    return batch;
  }

  for (const entry of payload.entry ?? []) {
    for (const change of entry?.changes ?? []) {
      const field = String(change?.field || '');
      const value = (change?.value || {}) as Record<string, any>;

      if (field === 'message_template_status_update') {
        const templateId = String(value.message_template_id || '');
        const event = String(value.event || '');
        if (templateId && event) {
          batch.templateStatuses.push({
            dedupeKey: `tpl:${templateId}:${event}`,
            templateId,
            templateName: String(value.message_template_name || ''),
            language: String(value.message_template_language || ''),
            status: event,
            reason: value.reason ? String(value.reason) : null,
          });
        }
        continue;
      }

      if (field === 'account_alerts') {
        const alertId = String(value.alert_id || value.entity_id || JSON.stringify(value).slice(0, 48));
        batch.accountAlerts.push({
          dedupeKey: `alert:${alertId}`,
          rawType: String(value.alert_type || 'account_alert'),
          payload: value,
        });
        continue;
      }

      if (field !== 'messages') continue;

      const contactMap = new Map<string, string>();
      for (const c of value.contacts ?? []) {
        const waId = normalizeMxWhatsAppDigits(String(c?.wa_id || ''));
        const name = String(c?.profile?.name || '').trim();
        if (waId && name) contactMap.set(waId, name);
      }

      for (const st of value.statuses ?? []) {
        const wamid = String(st?.id || '');
        const status = String(st?.status || '') as WhatsAppMessageDeliveryStatus;
        if (!wamid || !status) continue;

        batch.statuses.push({
          dedupeKey: `status:${wamid}:${status}`,
          wamid,
          recipientDigits: normalizeMxWhatsAppDigits(String(st?.recipient_id || '')),
          status,
          timestamp: String(st?.timestamp || ''),
          pricingCategory: st?.pricing?.category ? String(st.pricing.category) : undefined,
          errorCode: typeof st?.errors?.[0]?.code === 'number' ? st.errors[0].code : undefined,
          errorMessage: st?.errors?.[0]?.message ? String(st.errors[0].message) : undefined,
        });
      }

      for (const msg of value.messages ?? []) {
        const wamid = String(msg?.id || '');
        if (!wamid) continue;

        const fromDigits = normalizeMxWhatsAppDigits(String(msg?.from || ''));
        let flowResponse: Record<string, unknown> | undefined;
        if (msg?.interactive?.type === 'nfm_reply' && msg?.interactive?.nfm_reply?.response_json) {
          try {
            const parsed = JSON.parse(String(msg.interactive.nfm_reply.response_json));
            if (parsed && typeof parsed === 'object') {
              flowResponse = parsed as Record<string, unknown>;
            }
          } catch {
            flowResponse = undefined;
          }
        }

        const mediaObj = msg?.image || msg?.document;

        batch.messages.push({
          dedupeKey: `msg:${wamid}`,
          wamid,
          fromDigits,
          contactName: contactMap.get(fromDigits),
          type: String(msg?.type || 'unknown'),
          textBody: msg?.text?.body ? String(msg.text.body) : undefined,
          buttonReplyId: msg?.interactive?.button_reply?.id
            ? String(msg.interactive.button_reply.id)
            : undefined,
          buttonReplyTitle: msg?.interactive?.button_reply?.title
            ? String(msg.interactive.button_reply.title)
            : undefined,
          listReplyId: msg?.interactive?.list_reply?.id
            ? String(msg.interactive.list_reply.id)
            : undefined,
          listReplyTitle: msg?.interactive?.list_reply?.title
            ? String(msg.interactive.list_reply.title)
            : undefined,
          flowResponse,
          mediaId: mediaObj?.id ? String(mediaObj.id) : undefined,
          mediaSha256: mediaObj?.sha256 ? String(mediaObj.sha256) : undefined,
          mediaMimeType: mediaObj?.mime_type ? String(mediaObj.mime_type) : undefined,
          caption: mediaObj?.caption ? String(mediaObj.caption) : undefined,
        });
      }
    }
  }

  return batch;
}
