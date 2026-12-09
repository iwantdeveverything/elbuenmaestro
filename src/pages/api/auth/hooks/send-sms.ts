import type { APIRoute } from 'astro';
import {
  getWhatsAppCloudConfig,
  sendWhatsAppAuthOtpTemplate,
} from '../../../../modules/whatsapp/cloudClient.ts';
import { verifyStandardWebhook } from '../../../../modules/whatsapp/webhookSecurity.ts';
import { getTicketRepository } from '../../../../modules/tickets/infrastructure/repositoryFactory.ts';

export const prerender = false;

interface SendSmsHookPayload {
  user?: {
    id?: string;
    phone?: string;
  };
  sms?: {
    otp?: string;
  };
}

function readHookSecret(): string {
  const metaVal =
    typeof import.meta !== 'undefined'
      ? ((import.meta as any).env?.SEND_SMS_HOOK_SECRET as string | undefined)
      : undefined;
  return (metaVal || process.env.SEND_SMS_HOOK_SECRET || '').trim();
}

export const POST: APIRoute = async ({ request }) => {
  const hookSecret = readHookSecret();
  const waConfig = getWhatsAppCloudConfig();

  if (!hookSecret || !waConfig) {
    return Response.json(
      { error: { http_code: 500, message: 'WhatsApp SEND_SMS hook secrets not configured.' } },
      { status: 500 }
    );
  }

  const rawBody = await request.text();
  const validSignature = verifyStandardWebhook({
    rawBody,
    headers: request.headers,
    rawSecret: hookSecret,
  });

  if (!validSignature) {
    return Response.json(
      { error: { http_code: 401, message: 'Invalid Standard Webhooks signature.' } },
      { status: 401 }
    );
  }

  let payload: SendSmsHookPayload;
  try {
    payload = JSON.parse(rawBody) as SendSmsHookPayload;
  } catch {
    return Response.json(
      { error: { http_code: 400, message: 'Invalid JSON payload.' } },
      { status: 400 }
    );
  }

  const phone = String(payload.user?.phone || '').trim();
  const otp = String(payload.sms?.otp || '').trim();

  if (!phone || !otp) {
    return Response.json(
      { error: { http_code: 400, message: 'Missing user.phone or sms.otp.' } },
      { status: 400 }
    );
  }

  try {
    const { messageId, toDigits } = await sendWhatsAppAuthOtpTemplate(waConfig, {
      toPhone: phone,
      otpCode: otp,
    });

    const repo = getTicketRepository();
    await repo.upsertWhatsAppMessage({
      wamid: messageId,
      recipientDigits: toDigits,
      direction: 'outbound',
      category: 'authentication',
      templateName: waConfig.otpTemplateName,
      status: 'sent',
    });

    return Response.json({}, { status: 200 });
  } catch (err: any) {
    return Response.json(
      {
        error: {
          http_code: 502,
          message: err?.message || 'Meta WhatsApp Cloud API OTP dispatch failed.',
        },
      },
      { status: 500 }
    );
  }
};
