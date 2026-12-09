import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { formatE164Mx, maskPhoneForDisplay, normalizeMxWhatsAppDigits, phonesMatchMx } from './phone.ts';
import {
  handleWebhookChallenge,
  verifyMetaWebhookSignature,
  verifyStandardWebhook,
} from './webhookSecurity.ts';
import { parseMetaWebhookPayload } from './webhookRouter.ts';

describe('whatsapp/phone MX normalization', () => {
  it('collapses 10-digit, +52, and legacy 521 WhatsApp IDs into canonical 52XXXXXXXXXX', () => {
    assert.equal(normalizeMxWhatsAppDigits('998 111 2233'), '529981112233');
    assert.equal(normalizeMxWhatsAppDigits('+52 998 111 2233'), '529981112233');
    assert.equal(normalizeMxWhatsAppDigits('5219981112233'), '529981112233');
    assert.equal(formatE164Mx('5219981112233'), '+529981112233');
    assert.equal(phonesMatchMx('5219981112233', '9981112233'), true);
    assert.equal(phonesMatchMx('5219981112233', '9989998888'), false);
    assert.equal(maskPhoneForDisplay('5219981112233'), '+52 •••• 2233');
  });
});

describe('whatsapp/webhookSecurity', () => {
  it('verifies Meta X-Hub-Signature-256 over raw body bytes and rejects tampering', () => {
    const appSecret = 'meta-app-secret-test-123456';
    const rawBody = JSON.stringify({ object: 'whatsapp_business_account', entry: [] });
    const sig = `sha256=${createHmac('sha256', appSecret).update(rawBody).digest('hex')}`;

    assert.equal(verifyMetaWebhookSignature(appSecret, rawBody, sig), true);
    assert.equal(verifyMetaWebhookSignature(appSecret, `${rawBody} `, sig), false);
    assert.equal(verifyMetaWebhookSignature(appSecret, rawBody, 'sha256=deadbeef'), false);
    assert.equal(verifyMetaWebhookSignature(appSecret, rawBody, undefined), false);
  });

  it('handles Meta GET challenge handshake in constant time', async () => {
    const url = new URL(
      'https://example.com/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=tok_123&hub.challenge=ch_999'
    );
    const okRes = handleWebhookChallenge(url, 'tok_123');
    assert.equal(okRes.status, 200);
    assert.equal(await okRes.text(), 'ch_999');

    const badRes = handleWebhookChallenge(url, 'wrong_tok');
    assert.equal(badRes.status, 403);
  });

  it('verifies Standard Webhooks (Supabase SEND_SMS hook) including rotation and replay guard', () => {
    const rawKey = Buffer.from('super-secret-hook-key-32-bytes!!').toString('base64');
    const hookSecret = `v1,whsec_${rawKey}`;
    const rotatedSecret = `v1,whsec_${Buffer.from('old-key').toString('base64')}|${hookSecret}`;
    const rawBody = JSON.stringify({ user: { phone: '+529981112233' }, sms: { otp: '482910' } });
    const webhookId = 'msg_abc123';
    const nowSec = 1_765_000_000;
    const sig = createHmac('sha256', Buffer.from(rawKey, 'base64'))
      .update(`${webhookId}.${nowSec}.${rawBody}`, 'utf8')
      .digest('base64');

    const headers = {
      'webhook-id': webhookId,
      'webhook-timestamp': String(nowSec),
      'webhook-signature': `v1,${sig}`,
    };

    assert.equal(
      verifyStandardWebhook({ rawBody, headers, rawSecret: rotatedSecret, nowSeconds: nowSec + 10 }),
      true
    );
    // Reject outside 5-minute replay tolerance
    assert.equal(
      verifyStandardWebhook({ rawBody, headers, rawSecret: rotatedSecret, nowSeconds: nowSec + 400 }),
      false
    );
    // Reject tampered body
    assert.equal(
      verifyStandardWebhook({
        rawBody: rawBody.replace('482910', '000000'),
        headers,
        rawSecret: rotatedSecret,
        nowSeconds: nowSec,
      }),
      false
    );
  });
});

describe('whatsapp/webhookRouter', () => {
  it('parses statuses, failed 131047 errors, interactive button/nfm_reply, media, and template updates', () => {
    const batch = parseMetaWebhookPayload({
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                contacts: [{ wa_id: '5219981112233', profile: { name: 'Roberto' } }],
                statuses: [
                  {
                    id: 'wamid.out.1',
                    status: 'failed',
                    timestamp: '1765000000',
                    recipient_id: '5219981112233',
                    pricing: { category: 'utility' },
                    errors: [{ code: 131047, message: 'Beyond 24h window' }],
                  },
                ],
                messages: [
                  {
                    id: 'wamid.in.1',
                    from: '5219981112233',
                    type: 'interactive',
                    interactive: {
                      type: 'button_reply',
                      button_reply: { id: 'HITO_APPROVE:hito-1', title: 'Aprobar Hito' },
                    },
                  },
                  {
                    id: 'wamid.in.2',
                    from: '5219981112233',
                    type: 'interactive',
                    interactive: {
                      type: 'nfm_reply',
                      nfm_reply: { response_json: '{"ticket":"EBM-2026-CANC","rating":"5"}' },
                    },
                  },
                  {
                    id: 'wamid.in.3',
                    from: '5219981112233',
                    type: 'image',
                    image: {
                      id: 'media-123',
                      mime_type: 'image/jpeg',
                      sha256: 'abcd1234',
                      caption: 'Avance de cimbra EBM-2026-OBRA',
                    },
                  },
                ],
              },
            },
            {
              field: 'message_template_status_update',
              value: {
                message_template_id: 999111,
                message_template_name: 'ebm_login_otp_es',
                message_template_language: 'es_MX',
                event: 'APPROVED',
              },
            },
          ],
        },
      ],
    });

    assert.equal(batch.statuses.length, 1);
    assert.equal(batch.statuses[0].errorCode, 131047);
    assert.equal(batch.statuses[0].recipientDigits, '529981112233');
    assert.equal(batch.statuses[0].dedupeKey, 'status:wamid.out.1:failed');

    assert.equal(batch.messages.length, 3);
    assert.equal(batch.messages[0].buttonReplyId, 'HITO_APPROVE:hito-1');
    assert.equal(batch.messages[0].fromDigits, '529981112233');
    assert.deepEqual(batch.messages[1].flowResponse, { ticket: 'EBM-2026-CANC', rating: '5' });
    assert.equal(batch.messages[2].mediaId, 'media-123');
    assert.equal(batch.messages[2].mediaSha256, 'abcd1234');

    assert.equal(batch.templateStatuses.length, 1);
    assert.equal(batch.templateStatuses[0].status, 'APPROVED');
  });
});
