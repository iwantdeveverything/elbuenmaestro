import { Webhook } from 'standardwebhooks';

interface SendSmsHookPayload {
  user?: {
    id?: string;
    phone?: string;
  };
  sms?: {
    otp?: string;
  };
}

function normalizeMxDigits(rawPhone: string): string {
  const digits = rawPhone.replace(/\D/g, '');
  if (digits.length === 10) return `52${digits}`;
  if (digits.length === 13 && digits.startsWith('521')) return `52${digits.slice(3)}`;
  return digits;
}

/**
 * Verifies a Supabase `SEND_SMS` HTTP hook request and dispatches the OTP via Meta WhatsApp Cloud API.
 */
export async function handleSupabaseSendSmsHook(request: Request): Promise<Response> {
  if (request.method !== 'POST') {
    return Response.json({ error: { message: 'Method not allowed' } }, { status: 405 });
  }

  const rawHookSecret = process.env.SEND_SMS_HOOK_SECRET || '';
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN || '';
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID || '';
  const templateName = process.env.WHATSAPP_OTP_TEMPLATE || 'ebm_login_otp_es';
  const graphVersion = process.env.WHATSAPP_GRAPH_VERSION || 'v27.0';

  if (!rawHookSecret || !accessToken || !phoneNumberId) {
    return Response.json(
      { error: { http_code: 500, message: 'WhatsApp OTP hook secrets not configured.' } },
      { status: 500 }
    );
  }

  const secretBase64 = rawHookSecret.replace(/^v1,whsec_/, '');
  const rawBody = await request.text();
  const headers = Object.fromEntries(request.headers.entries());

  let event: SendSmsHookPayload;
  try {
    const wh = new Webhook(secretBase64);
    event = wh.verify(rawBody, headers) as SendSmsHookPayload;
  } catch {
    return Response.json(
      { error: { http_code: 401, message: 'Invalid webhook signature.' } },
      { status: 401 }
    );
  }

  const phone = event.user?.phone || '';
  const otp = event.sms?.otp || '';
  if (!phone || !otp) {
    return Response.json(
      { error: { http_code: 400, message: 'Missing user.phone or sms.otp in hook payload.' } },
      { status: 400 }
    );
  }

  const waResponse = await fetch(
    `https://graph.facebook.com/${graphVersion}/${phoneNumberId}/messages`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: normalizeMxDigits(phone),
        type: 'template',
        template: {
          name: templateName,
          language: { code: 'es_MX' },
          components: [
            {
              type: 'body',
              parameters: [{ type: 'text', text: otp }],
            },
            {
              type: 'button',
              sub_type: 'url',
              index: '0',
              parameters: [{ type: 'text', text: otp }],
            },
          ],
        },
      }),
    }
  );

  if (!waResponse.ok) {
    return Response.json(
      { error: { http_code: 502, message: `Meta Graph API returned ${waResponse.status}` } },
      { status: 500 }
    );
  }

  return Response.json({}, { status: 200 });
}
