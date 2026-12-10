import { createHash, timingSafeEqual } from 'node:crypto';
import { normalizeMxWhatsAppDigits } from './phone.ts';
import { isProductionEnv } from '../security/env.ts';

export interface WhatsAppCloudConfig {
  accessToken: string;
  phoneNumberId: string;
  businessAccountId: string;
  appSecret: string;
  verifyToken: string;
  otpTemplateName: string;
  graphVersion: string;
  apiBaseUrl: string;
}

function readEnv(key: string): string {
  const metaVal =
    typeof import.meta !== 'undefined' ? ((import.meta as any).env?.[key] as string | undefined) : undefined;
  return (metaVal || process.env[key] || '').trim();
}

export function getWhatsAppWebhookVerifyToken(): string {
  return readEnv('WHATSAPP_WEBHOOK_VERIFY_TOKEN');
}

export function getMetaAppSecret(): string {
  return readEnv('META_APP_SECRET');
}

export function getWhatsAppCloudConfig(): WhatsAppCloudConfig | null {
  const accessToken = readEnv('WHATSAPP_ACCESS_TOKEN');
  const phoneNumberId = readEnv('WHATSAPP_PHONE_NUMBER_ID');
  const businessAccountId = readEnv('WHATSAPP_BUSINESS_ACCOUNT_ID');
  const appSecret = readEnv('META_APP_SECRET');
  const verifyToken = readEnv('WHATSAPP_WEBHOOK_VERIFY_TOKEN');
  const otpTemplateName = readEnv('WHATSAPP_OTP_TEMPLATE') || 'ebm_login_otp_es';
  const graphVersion = readEnv('WHATSAPP_GRAPH_VERSION') || 'v27.0';
  const apiBaseUrl = (readEnv('WHATSAPP_API_BASE_URL') || 'https://graph.facebook.com').replace(/\/+$/, '');

  if (!accessToken || !phoneNumberId) {
    return null;
  }

  return {
    accessToken,
    phoneNumberId,
    businessAccountId,
    appSecret,
    verifyToken,
    otpTemplateName,
    graphVersion,
    apiBaseUrl,
  };
}

export function isWhatsAppEmulatorMode(): boolean {
  const baseUrl = readEnv('WHATSAPP_API_BASE_URL');
  return !isProductionEnv() && Boolean(baseUrl && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?/i.test(baseUrl));
}

async function postMessagesEndpoint(
  config: WhatsAppCloudConfig,
  payload: Record<string, unknown>
): Promise<{ messageId: string }> {
  const url = `${config.apiBaseUrl}/${config.graphVersion}/${config.phoneNumberId}/messages`;
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const data = (await response.json().catch(() => ({}))) as {
    messages?: Array<{ id?: string }>;
    error?: { message?: string; code?: number };
  };

  if (!response.ok || !data.messages?.[0]?.id) {
    throw new Error(
      `Meta WhatsApp Cloud API error (${response.status}): ${data.error?.message || 'Delivery rejected'}`
    );
  }

  return { messageId: data.messages[0].id };
}

/**
 * Dispatches an approved Meta Authentication template (`category: "authentication"`, `copy_code` button).
 */
export async function sendWhatsAppAuthOtpTemplate(
  config: WhatsAppCloudConfig,
  params: {
    toPhone: string;
    otpCode: string;
    templateName?: string;
    languageCode?: string;
  }
): Promise<{ messageId: string; toDigits: string }> {
  const toDigits = normalizeMxWhatsAppDigits(params.toPhone);
  const { messageId } = await postMessagesEndpoint(config, {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: toDigits,
    type: 'template',
    template: {
      name: params.templateName || config.otpTemplateName,
      language: { code: params.languageCode || 'es_MX' },
      components: [
        {
          type: 'body',
          parameters: [{ type: 'text', text: params.otpCode }],
        },
        {
          type: 'button',
          sub_type: 'url',
          index: '0',
          parameters: [{ type: 'text', text: params.otpCode }],
        },
      ],
    },
  });
  return { messageId, toDigits };
}

/**
 * Dispatches an approved Utility template (e.g., outside the 24h service window or `131047` fallback).
 */
export async function sendWhatsAppUtilityTemplate(
  config: WhatsAppCloudConfig,
  params: {
    toPhone: string;
    templateName: string;
    bodyParams: string[];
    languageCode?: string;
  }
): Promise<{ messageId: string; toDigits: string }> {
  const toDigits = normalizeMxWhatsAppDigits(params.toPhone);
  const { messageId } = await postMessagesEndpoint(config, {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: toDigits,
    type: 'template',
    template: {
      name: params.templateName,
      language: { code: params.languageCode || 'es_MX' },
      components: [
        {
          type: 'body',
          parameters: params.bodyParams.map((text) => ({ type: 'text', text })),
        },
      ],
    },
  });
  return { messageId, toDigits };
}

/**
 * Sends a 1-tap interactive reply-button message (up to 3 buttons) inside an active 24h window.
 */
export async function sendWhatsAppInteractiveButtons(
  config: WhatsAppCloudConfig,
  params: {
    toPhone: string;
    bodyText: string;
    buttons: Array<{ id: string; title: string }>;
    headerText?: string;
    footerText?: string;
  }
): Promise<{ messageId: string; toDigits: string }> {
  const toDigits = normalizeMxWhatsAppDigits(params.toPhone);
  const interactive: Record<string, unknown> = {
    type: 'button',
    body: { text: params.bodyText },
    action: {
      buttons: params.buttons.slice(0, 3).map((b) => ({
        type: 'reply',
        reply: { id: b.id, title: b.title.slice(0, 20) },
      })),
    },
  };
  if (params.headerText) interactive.header = { type: 'text', text: params.headerText.slice(0, 60) };
  if (params.footerText) interactive.footer = { text: params.footerText.slice(0, 60) };

  const { messageId } = await postMessagesEndpoint(config, {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: toDigits,
    type: 'interactive',
    interactive,
  });
  return { messageId, toDigits };
}

export async function sendWhatsAppTextMessage(
  config: WhatsAppCloudConfig,
  toPhone: string,
  bodyText: string
): Promise<{ messageId: string; toDigits: string }> {
  const toDigits = normalizeMxWhatsAppDigits(toPhone);
  const { messageId } = await postMessagesEndpoint(config, {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: toDigits,
    type: 'text',
    text: { preview_url: false, body: bodyText },
  });
  return { messageId, toDigits };
}

/**
 * Marks an inbound message as read and displays a 25s typing indicator while processing.
 */
export async function markAsReadWithTyping(
  config: WhatsAppCloudConfig,
  messageId: string
): Promise<void> {
  const url = `${config.apiBaseUrl}/${config.graphVersion}/${config.phoneNumberId}/messages`;
  await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      status: 'read',
      message_id: messageId,
      typing_indicator: { type: 'text' },
    }),
  });
}

/**
 * Downloads media from Meta Cloud API and validates byte limits + SHA-256 integrity before storage.
 */
export async function downloadAndVerifyWhatsAppMedia(
  config: WhatsAppCloudConfig,
  params: {
    mediaId: string;
    expectedSha256?: string;
    maxBytes: number;
  }
): Promise<{ buffer: Uint8Array; mimeType: string }> {
  const metaUrl = `${config.apiBaseUrl}/${config.graphVersion}/${encodeURIComponent(params.mediaId)}`;
  const metaRes = await fetch(metaUrl, {
    headers: { Authorization: `Bearer ${config.accessToken}` },
  });
  if (!metaRes.ok) {
    throw new Error(`Meta media metadata lookup failed (${metaRes.status})`);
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
    throw new Error(`WhatsApp media exceeds byte limit (${metaJson.file_size} > ${params.maxBytes})`);
  }

  const binRes = await fetch(metaJson.url, {
    headers: { Authorization: `Bearer ${config.accessToken}` },
  });
  if (!binRes.ok) {
    throw new Error(`Meta media binary download failed (${binRes.status})`);
  }

  const buffer = new Uint8Array(await binRes.arrayBuffer());
  if (buffer.byteLength === 0 || buffer.byteLength > params.maxBytes) {
    throw new Error(`Downloaded media size invalid (${buffer.byteLength})`);
  }

  if (params.expectedSha256) {
    const actualSha256 = createHash('sha256').update(buffer).digest('hex').toLowerCase();
    const expectedNormalized = params.expectedSha256.trim().toLowerCase();
    const actualBuf = Buffer.from(actualSha256, 'utf8');
    const expectedBuf = Buffer.from(expectedNormalized, 'utf8');
    if (actualBuf.length !== expectedBuf.length || !timingSafeEqual(actualBuf, expectedBuf)) {
      throw new Error('WhatsApp media SHA-256 integrity mismatch');
    }
  }

  return { buffer, mimeType: metaJson.mime_type };
}
