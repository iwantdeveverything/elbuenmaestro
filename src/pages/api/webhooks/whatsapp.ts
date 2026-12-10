import type { APIRoute } from 'astro';
import { getWhatsAppWebhookVerifyToken } from '../../../modules/whatsapp/cloudClient.ts';
import { handleWebhookChallenge } from '../../../modules/whatsapp/webhookSecurity.ts';
import { processMetaWebhookPost } from '../../../modules/whatsapp/webhookProcessor.ts';
import { getTicketRepository } from '../../../modules/tickets/infrastructure/repositoryFactory.ts';

export const prerender = false;

export const GET: APIRoute = async ({ url }) => {
  const verifyToken = getWhatsAppWebhookVerifyToken();
  if (!verifyToken) {
    return new Response('Webhook not configured', { status: 503 });
  }
  return handleWebhookChallenge(url, verifyToken);
};

export const POST: APIRoute = async ({ request, locals }) => {
  return processMetaWebhookPost({
    request,
    repo: getTicketRepository(),
    localsWaitUntil: (locals as { waitUntil?: (p: Promise<unknown>) => void } | undefined)?.waitUntil,
  });
};
