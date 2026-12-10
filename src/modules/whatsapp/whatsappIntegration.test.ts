import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { LocalFallbackTicketRepository } from '../tickets/infrastructure/localFallbackRepository.ts';
import { getWhatsAppWebhookVerifyToken } from './cloudClient.ts';
import { notifyTicketEventViaWhatsApp } from './ticketNotifier.ts';
import { processMetaWebhookPost } from './webhookProcessor.ts';
import { handleWebhookChallenge } from './webhookSecurity.ts';

const VALID_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const VALID_PNG_BYTES = Buffer.from(VALID_PNG_BASE64, 'base64');
const VALID_PNG_SHA256 = createHash('sha256').update(VALID_PNG_BYTES).digest('hex');

const ENV_KEYS = [
  'WHATSAPP_ACCESS_TOKEN',
  'WHATSAPP_PHONE_NUMBER_ID',
  'WHATSAPP_BUSINESS_ACCOUNT_ID',
  'META_APP_SECRET',
  'WHATSAPP_WEBHOOK_VERIFY_TOKEN',
  'WHATSAPP_UTILITY_TEMPLATE',
  'WHATSAPP_API_BASE_URL',
  'WHATSAPP_GRAPH_VERSION',
] as const;

const savedEnv: Record<string, string | undefined> = {};

function snapshotEnv(): void {
  for (const k of ENV_KEYS) {
    savedEnv[k] = process.env[k];
  }
}

function restoreEnv(): void {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
}

function signMetaPayload(appSecret: string, rawBody: string): string {
  return `sha256=${createHmac('sha256', appSecret).update(rawBody, 'utf8').digest('hex')}`;
}

describe('whatsapp/end-to-end integration (notifier + webhook processor)', () => {
  let server: http.Server | null = null;

  afterEach(async () => {
    restoreEnv();
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = null;
    }
  });

  it('dispatches outbound notifications, processes signed statuses/131047/image/interactive/nfm_reply webhooks with idempotency and waitUntil', async () => {
    snapshotEnv();

    const outboundPayloads: Array<Record<string, any>> = [];
    let msgCounter = 0;

    server = http.createServer(async (req, res) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1');

      if (req.method === 'POST' && url.pathname === '/v27.0/pn_test_1/messages') {
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(Buffer.from(c));
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, any>;
        outboundPayloads.push(body);
        msgCounter += 1;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ messages: [{ id: `wamid.mock.${msgCounter}` }] }));
        return;
      }

      if (req.method === 'GET' && url.pathname === '/v27.0/media_ok_1') {
        const addr = server!.address() as { port: number };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            messaging_product: 'whatsapp',
            url: `http://127.0.0.1:${addr.port}/media-bin/media_ok_1`,
            mime_type: 'image/png',
            file_size: VALID_PNG_BYTES.byteLength,
          })
        );
        return;
      }

      if (req.method === 'GET' && url.pathname === '/media-bin/media_ok_1') {
        res.writeHead(200, { 'Content-Type': 'image/png' });
        res.end(VALID_PNG_BYTES);
        return;
      }

      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', () => resolve()));
    const { port } = server.address() as { port: number };

    const appSecret = 'test-meta-app-secret-integration-32';
    process.env.WHATSAPP_ACCESS_TOKEN = 'test-system-user-token';
    process.env.WHATSAPP_PHONE_NUMBER_ID = 'pn_test_1';
    process.env.WHATSAPP_BUSINESS_ACCOUNT_ID = 'waba_test_1';
    process.env.META_APP_SECRET = appSecret;
    process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN = 'verify_tok_1';
    process.env.WHATSAPP_UTILITY_TEMPLATE = 'ebm_obra_actualizacion_es';
    process.env.WHATSAPP_API_BASE_URL = `http://127.0.0.1:${port}`;
    process.env.WHATSAPP_GRAPH_VERSION = 'v27.0';

    const repo = new LocalFallbackTicketRepository();
    const maestro = await repo.getMaestroByPhone('9981112233');
    assert.ok(maestro);

    const ticket = await repo.createTicket({
      clienteNombre: 'Elena Ríos',
      clienteTelefono: '9985550011',
      zona: 'Residencial Cumbres',
      servicioSolicitado: 'Construcción de Bardas',
      requerimientosCliente: 'Barda perimetral de 10m con acabado fino.',
      maestroId: maestro.id,
      citaFecha: '2026-12-15 10:00',
    });

    await repo.submitPresupuesto({
      ticketId: ticket.id,
      maestroId: maestro.id,
      presupuestoDetalle: 'Cimentación, desplante, block 15cm y repellado.',
      presupuestoManoObra: 12000,
      presupuestoMaterialesEstimado: 8000,
      presupuestoDiasEstimados: 5,
      evidenciaFotoUrl: `data:image/png;base64,${VALID_PNG_BASE64}`,
      evidenciaDescripcion: 'Levantamiento inicial',
      firmaMaestroData: `data:image/png;base64,${VALID_PNG_BASE64}`,
      firmaMaestroNombre: maestro.nombre,
    });

    const signedTicket = await repo.signClientePresupuesto({
      codigo: ticket.codigo,
      firmaClienteNombre: 'Elena Ríos',
      firmaClienteData: `data:image/png;base64,${VALID_PNG_BASE64}`,
    });

    const withHito = await repo.createHito({
      ticketId: signedTicket.id,
      titulo: 'Cimentación completa',
      pesoPorcentaje: 50,
    });
    const hito = withHito.hitos![0];

    await repo.updateHitoEstado({
      ticketId: signedTicket.id,
      hitoId: hito.id,
      estado: 'enviado_revision',
      actorRol: 'maestro',
      actorNombre: maestro.nombre,
    });

    // 1. Outbound utility notification + interactive hito review
    const notifyCita = await notifyTicketEventViaWhatsApp(repo, {
      kind: 'cita_assigned',
      ticket: withHito,
    });
    assert.equal(notifyCita.sent, true);
    assert.ok(notifyCita.wamid);

    const notifyHito = await notifyTicketEventViaWhatsApp(repo, {
      kind: 'hito_review',
      ticket: withHito,
      hito: { id: hito.id, titulo: hito.titulo, pesoPorcentaje: hito.pesoPorcentaje },
    });
    assert.equal(notifyHito.sent, true);
    assert.equal(outboundPayloads.length, 2);
    assert.equal(outboundPayloads[0].type, 'template');
    assert.equal(outboundPayloads[1].type, 'interactive');

    // 2. Signed webhook via waitUntil: 131047 failed status + image evidence + interactive approve + nfm_reply
    const uniqueSuffix = randomUUID();
    const webhookPayload = {
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                contacts: [{ wa_id: '5219981112233', profile: { name: 'Maestro Roberto' } }],
                statuses: [
                  {
                    id: notifyHito.wamid,
                    status: 'failed',
                    timestamp: '1765300000',
                    recipient_id: '5219985550011',
                    pricing: { category: 'utility' },
                    errors: [{ code: 131047, message: 'Outside 24h window' }],
                  },
                ],
                messages: [
                  {
                    id: `wamid.in.img.${uniqueSuffix}`,
                    from: '5219981112233',
                    type: 'image',
                    image: {
                      id: 'media_ok_1',
                      mime_type: 'image/png',
                      sha256: VALID_PNG_SHA256,
                      caption: `Avance cimbra ${ticket.codigo}`,
                    },
                  },
                  {
                    id: `wamid.in.btn.${uniqueSuffix}`,
                    from: '5219985550011',
                    type: 'interactive',
                    interactive: {
                      type: 'button_reply',
                      button_reply: { id: `HITO_APPROVE:${ticket.id}:${hito.id}`, title: 'Aprobar Hito' },
                    },
                  },
                  {
                    id: `wamid.in.flow.${uniqueSuffix}`,
                    from: '5219985550011',
                    type: 'interactive',
                    interactive: {
                      type: 'nfm_reply',
                      nfm_reply: {
                        response_json: JSON.stringify({ ticket: ticket.codigo, rating: '5' }),
                      },
                    },
                  },
                ],
              },
            },
          ],
        },
      ],
    };

    const rawBody = JSON.stringify(webhookPayload);
    const sig = signMetaPayload(appSecret, rawBody);
    const bgPromises: Promise<unknown>[] = [];

    const req = new Request('https://www.elbuenmaestrocancun.com/api/webhooks/whatsapp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-hub-signature-256': sig,
      },
      body: rawBody,
    });

    const res = await processMetaWebhookPost({
      request: req,
      repo,
      localsWaitUntil: (p) => {
        bgPromises.push(p);
      },
    });
    assert.equal(res.status, 200);
    assert.equal(bgPromises.length, 1);
    await Promise.all(bgPromises);

    const updatedTicket = await repo.getTicketById(ticket.id);
    assert.ok(updatedTicket);
    // Hito approved via WhatsApp button -> 50% progress automatically calculated
    assert.equal(updatedTicket.porcentajeAvance, 50);
    assert.equal(updatedTicket.estado, 'en_obra');
    // Photo evidence ingested from WhatsApp media endpoint (1 from visita + 1 from WhatsApp)
    assert.equal(updatedTicket.evidencias.length, 2);
    assert.ok(updatedTicket.evidencias.some((e) => e.autorNombre.includes('WhatsApp')));
    // WhatsApp Flow event recorded in immutable audit chain
    assert.ok(updatedTicket.eventos?.some((ev) => ev.eventType === 'whatsapp.flow_submitted'));
    // Fallback utility template fired on 131047 + confirmation messages sent
    assert.ok(outboundPayloads.some((p) => p.type === 'template' && p.to === '529985550011'));

    // 3. Replay identical webhook -> idempotent, no duplicate evidence added
    const replayReq = new Request('https://www.elbuenmaestrocancun.com/api/webhooks/whatsapp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-hub-signature-256': sig,
      },
      body: rawBody,
    });
    const replayRes = await processMetaWebhookPost({ request: replayReq, repo });
    assert.equal(replayRes.status, 200);
    const afterReplay = await repo.getTicketById(ticket.id);
    assert.equal(afterReplay?.evidencias.length, 2);
  });

  it('supports webhook challenge and signed POST ingestion during partial onboarding before access token is provisioned', async () => {
    snapshotEnv();
    delete process.env.WHATSAPP_ACCESS_TOKEN;
    delete process.env.WHATSAPP_PHONE_NUMBER_ID;
    process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN = 'verify_only_token_123';
    process.env.META_APP_SECRET = 'meta_secret_only_123';

    const verifyToken = getWhatsAppWebhookVerifyToken();
    assert.equal(verifyToken, 'verify_only_token_123');
    const challengeRes = handleWebhookChallenge(
      new URL(
        'https://www.elbuenmaestrocancun.com/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=verify_only_token_123&hub.challenge=987654'
      ),
      verifyToken
    );
    assert.equal(challengeRes.status, 200);
    assert.equal(await challengeRes.text(), '987654');

    const repo = new LocalFallbackTicketRepository();
    const rawBody = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'waba_partial',
          changes: [
            {
              field: 'message_template_status_update',
              value: {
                event: 'APPROVED',
                message_template_id: 'tpl_partial_1',
                message_template_name: 'ebm_login_otp_es',
                message_template_language: 'es_MX',
              },
            },
          ],
        },
      ],
    });

    const req = new Request('https://www.elbuenmaestrocancun.com/api/webhooks/whatsapp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-hub-signature-256': signMetaPayload('meta_secret_only_123', rawBody),
      },
      body: rawBody,
    });
    const res = await processMetaWebhookPost({ request: req, repo });
    assert.equal(res.status, 200);
    assert.equal(await repo.tryClaimWebhookEvent('tpl:tpl_partial_1:APPROVED', 'check'), false);
  });
});
