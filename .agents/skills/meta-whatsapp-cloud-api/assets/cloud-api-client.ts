import { createHmac, timingSafeEqual } from 'node:crypto';

export interface MetaCloudConfig {
  accessToken: string;
  phoneNumberId: string;
  graphVersion?: string;
}

/**
 * Normalizes Mexican phone numbers to canonical 12-digit E.164 digits without `+` (`52XXXXXXXXXX`),
 * collapsing legacy WhatsApp `521XXXXXXXXXX` mobile `wa_id` formats into `52XXXXXXXXXX`.
 */
export function normalizeMxWhatsAppDigits(rawPhone: string): string {
  const digits = rawPhone.replace(/\D/g, '');
  if (digits.length === 10) {
    return `52${digits}`;
  }
  if (digits.length === 13 && digits.startsWith('521')) {
    return `52${digits.slice(3)}`;
  }
  return digits;
}

/**
 * Verifies Meta `X-Hub-Signature-256` against raw request bytes using constant-time comparison.
 */
export function verifyMetaWebhookSignature(
  appSecret: string,
  rawBody: string | Buffer,
  signatureHeader: string | null | undefined
): boolean {
  if (!appSecret || !signatureHeader || !signatureHeader.startsWith('sha256=')) {
    return false;
  }

  const providedHex = signatureHeader.slice('sha256='.length).trim();
  if (!/^[0-9a-f]{64}$/i.test(providedHex)) {
    return false;
  }

  const expectedHex = createHmac('sha256', appSecret).update(rawBody).digest('hex');
  return timingSafeEqual(Buffer.from(providedHex, 'hex'), Buffer.from(expectedHex, 'hex'));
}

/**
 * Dispatches an approved Meta WhatsApp Cloud API Authentication template (`copy_code` / `one_tap`).
 */
export async function sendWhatsAppAuthOtp(
  config: MetaCloudConfig,
  params: {
    toPhone: string;
    otpCode: string;
    templateName: string;
    languageCode?: string;
  }
): Promise<{ messageId: string }> {
  const version = config.graphVersion || 'v27.0';
  const to = normalizeMxWhatsAppDigits(params.toPhone);

  const response = await fetch(
    `https://graph.facebook.com/${version}/${config.phoneNumberId}/messages`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to,
        type: 'template',
        template: {
          name: params.templateName,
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
      }),
    }
  );

  const payload = (await response.json()) as {
    messages?: Array<{ id?: string }>;
    error?: { message?: string; code?: number };
  };

  if (!response.ok || !payload.messages?.[0]?.id) {
    throw new Error(
      `Meta WhatsApp Cloud API error (${response.status}): ${payload.error?.message || 'Unknown error'}`
    );
  }

  return { messageId: payload.messages[0].id };
}
