import { createHash, timingSafeEqual } from 'node:crypto';
import { normalizeMxWhatsAppDigits, verifyMetaWebhookSignature } from './cloud-api-client.ts';

export interface WebhookStatusEvent {
  wamid: string;
  recipientDigits: string;
  status: 'sent' | 'delivered' | 'read' | 'failed';
  timestamp: string;
  pricingCategory?: string;
  errorCode?: number;
  errorMessage?: string;
}

export interface WebhookInboundMessage {
  wamid: string;
  fromDigits: string;
  type: string;
  textBody?: string;
  buttonReplyId?: string;
  listReplyId?: string;
  flowResponse?: Record<string, unknown>;
  mediaId?: string;
  mediaSha256?: string;
  mediaMimeType?: string;
}

export interface WebhookHandlers {
  isDuplicateEvent(dedupeKey: string): Promise<boolean>;
  recordEvent(dedupeKey: string, rawType: string): Promise<void>;
  onStatusUpdate(event: WebhookStatusEvent): Promise<void>;
  onInboundMessage(message: WebhookInboundMessage): Promise<void>;
  onTemplateStatusUpdate?(event: {
    templateId: string;
    templateName: string;
    language: string;
    status: string;
    reason?: string | null;
  }): Promise<void>;
}

/**
 * Handles Meta WhatsApp Cloud API `GET` subscription challenge with constant-time token verification.
 */
export function handleWebhookChallenge(requestUrl: URL, verifyToken: string): Response {
  const mode = requestUrl.searchParams.get('hub.mode') || '';
  const token = requestUrl.searchParams.get('hub.verify_token') || '';
  const challenge = requestUrl.searchParams.get('hub.challenge') || '';

  if (mode !== 'subscribe' || !verifyToken || !token) {
    return new Response('Forbidden', { status: 403 });
  }

  const a = createHash('sha256').update(token, 'utf8').digest();
  const b = createHash('sha256').update(verifyToken, 'utf8').digest();
  if (!timingSafeEqual(a, b)) {
    return new Response('Forbidden', { status: 403 });
  }

  return new Response(challenge, {
    status: 200,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}

/**
 * Marks an inbound message as read and displays a 25s typing indicator while backend work runs.
 */
export async function markAsReadWithTyping(params: {
  accessToken: string;
  phoneNumberId: string;
  messageId: string;
  graphVersion?: string;
}): Promise<void> {
  const version = params.graphVersion || 'v27.0';
  await fetch(`https://graph.facebook.com/${version}/${params.phoneNumberId}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      status: 'read',
      message_id: params.messageId,
      typing_indicator: { type: 'text' },
    }),
  });
}

/**
 * Downloads media from Meta Cloud API and verifies its SHA-256 digest before storage upload.
 */
export async function downloadAndVerifyWhatsAppMedia(params: {
  accessToken: string;
  mediaId: string;
  expectedSha256?: string;
  maxBytes: number;
  graphVersion?: string;
}): Promise<{ buffer: Uint8Array; mimeType: string }> {
  const version = params.graphVersion || 'v27.0';
  const metaRes = await fetch(`https://graph.facebook.com/${version}/${params.mediaId}`, {
    headers: { Authorization: `Bearer ${params.accessToken}` },
  });
  if (!metaRes.ok) {
    throw new Error(`Failed to fetch WhatsApp media metadata (${metaRes.status})`);
  }

  const metaJson = (await metaRes.json()) as {
    url?: string;
    mime_type?: string;
    file_size?: number;
  };
  if (!metaJson.url || !metaJson.mime_type) {
    throw new Error('Incomplete WhatsApp media metadata payload');
  }
  if (typeof metaJson.file_size === 'number' && metaJson.file_size > params.maxBytes) {
    throw new Error(`Media exceeds max size (${metaJson.file_size} > ${params.maxBytes})`);
  }

  const binRes = await fetch(metaJson.url, {
    headers: { Authorization: `Bearer ${params.accessToken}` },
  });
  if (!binRes.ok) {
    throw new Error(`Failed to download WhatsApp media binary (${binRes.status})`);
  }

  const buffer = new Uint8Array(await binRes.arrayBuffer());
  if (buffer.byteLength > params.maxBytes) {
    throw new Error(`Downloaded media exceeds max size (${buffer.byteLength} > ${params.maxBytes})`);
  }

  if (params.expectedSha256) {
    const actualSha256 = createHash('sha256').update(buffer).digest('hex');
    if (
      actualSha256.length !== params.expectedSha256.length ||
      !timingSafeEqual(Buffer.from(actualSha256, 'utf8'), Buffer.from(params.expectedSha256, 'utf8'))
    ) {
      throw new Error('WhatsApp media SHA-256 integrity mismatch');
    }
  }

  return { buffer, mimeType: metaJson.mime_type };
}

/**
 * Processes an authenticated Meta Cloud API `POST` webhook with idempotency and structured routing.
 */
export async function handleWebhookPost(
  request: Request,
  appSecret: string,
  handlers: WebhookHandlers
): Promise<Response> {
  const rawBody = await request.text();
  const signature = request.headers.get('x-hub-signature-256');

  if (!verifyMetaWebhookSignature(appSecret, rawBody, signature)) {
    return new Response('Invalid signature', { status: 403 });
  }

  const payload = JSON.parse(rawBody) as {
    object?: string;
    entry?: Array<{
      changes?: Array<{
        field?: string;
        value?: Record<string, any>;
      }>;
    }>;
  };

  if (payload.object !== 'whatsapp_business_account') {
    return new Response('Ignored', { status: 200 });
  }

  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const value = change.value ?? {};

      if (change.field === 'message_template_status_update' && handlers.onTemplateStatusUpdate) {
        const dedupeKey = `tpl:${value.message_template_id}:${value.event}`;
        if (!(await handlers.isDuplicateEvent(dedupeKey))) {
          await handlers.onTemplateStatusUpdate({
            templateId: String(value.message_template_id || ''),
            templateName: String(value.message_template_name || ''),
            language: String(value.message_template_language || ''),
            status: String(value.event || ''),
            reason: value.reason ?? null,
          });
          await handlers.recordEvent(dedupeKey, 'template_status');
        }
        continue;
      }

      if (change.field !== 'messages') continue;

      for (const st of value.statuses ?? []) {
        const dedupeKey = `status:${st.id}:${st.status}`;
        if (await handlers.isDuplicateEvent(dedupeKey)) continue;
        await handlers.onStatusUpdate({
          wamid: String(st.id),
          recipientDigits: normalizeMxWhatsAppDigits(String(st.recipient_id || '')),
          status: st.status,
          timestamp: String(st.timestamp || ''),
          pricingCategory: st.pricing?.category,
          errorCode: st.errors?.[0]?.code,
          errorMessage: st.errors?.[0]?.message,
        });
        await handlers.recordEvent(dedupeKey, `status:${st.status}`);
      }

      for (const msg of value.messages ?? []) {
        const dedupeKey = `msg:${msg.id}`;
        if (await handlers.isDuplicateEvent(dedupeKey)) continue;

        let flowResponse: Record<string, unknown> | undefined;
        if (msg.interactive?.type === 'nfm_reply' && msg.interactive.nfm_reply?.response_json) {
          try {
            flowResponse = JSON.parse(String(msg.interactive.nfm_reply.response_json));
          } catch {
            flowResponse = undefined;
          }
        }

        await handlers.onInboundMessage({
          wamid: String(msg.id),
          fromDigits: normalizeMxWhatsAppDigits(String(msg.from || '')),
          type: String(msg.type || 'unknown'),
          textBody: msg.text?.body,
          buttonReplyId: msg.interactive?.button_reply?.id,
          listReplyId: msg.interactive?.list_reply?.id,
          flowResponse,
          mediaId: msg.image?.id || msg.document?.id,
          mediaSha256: msg.image?.sha256 || msg.document?.sha256,
          mediaMimeType: msg.image?.mime_type || msg.document?.mime_type,
        });
        await handlers.recordEvent(dedupeKey, `msg:${msg.type}`);
      }
    }
  }

  return new Response('EVENT_RECEIVED', { status: 200 });
}
