import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Verifies Meta `X-Hub-Signature-256` (`sha256=<hex>`) over raw request bytes in constant time.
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
 * Handles Meta `GET` webhook verification handshake with constant-time token comparison.
 */
export function handleWebhookChallenge(requestUrl: URL, expectedVerifyToken: string): Response {
  const mode = requestUrl.searchParams.get('hub.mode') || '';
  const providedToken = requestUrl.searchParams.get('hub.verify_token') || '';
  const challenge = requestUrl.searchParams.get('hub.challenge') || '';

  if (mode !== 'subscribe' || !expectedVerifyToken || !providedToken) {
    return new Response('Forbidden', { status: 403 });
  }

  const a = createHash('sha256').update(providedToken, 'utf8').digest();
  const b = createHash('sha256').update(expectedVerifyToken, 'utf8').digest();
  if (!timingSafeEqual(a, b)) {
    return new Response('Forbidden', { status: 403 });
  }

  return new Response(challenge, {
    status: 200,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}

/**
 * Verifies Standard Webhooks signatures (`webhook-id`, `webhook-timestamp`, `webhook-signature`)
 * used by Supabase Auth `SEND_SMS` HTTP hooks. Supports `|`-separated secret rotation and enforces
 * a 5-minute replay window.
 */
export function verifyStandardWebhook(params: {
  rawBody: string;
  headers: Headers | Record<string, string | undefined>;
  rawSecret: string;
  nowSeconds?: number;
  toleranceSeconds?: number;
}): boolean {
  const getHeader = (name: string): string => {
    if (params.headers instanceof Headers) {
      return (params.headers.get(name) || '').trim();
    }
    const lower = name.toLowerCase();
    for (const [k, v] of Object.entries(params.headers)) {
      if (k.toLowerCase() === lower && typeof v === 'string') {
        return v.trim();
      }
    }
    return '';
  };

  const webhookId = getHeader('webhook-id');
  const webhookTimestampStr = getHeader('webhook-timestamp');
  const webhookSignature = getHeader('webhook-signature');

  if (!params.rawSecret || !webhookId || !webhookTimestampStr || !webhookSignature) {
    return false;
  }

  const timestampSec = Number(webhookTimestampStr);
  if (!Number.isFinite(timestampSec)) {
    return false;
  }

  const nowSec = params.nowSeconds ?? Math.floor(Date.now() / 1000);
  const tolerance = params.toleranceSeconds ?? 300;
  if (Math.abs(nowSec - timestampSec) > tolerance) {
    return false;
  }

  const signedContent = `${webhookId}.${webhookTimestampStr}.${params.rawBody}`;
  const candidateSignatures = webhookSignature
    .split(/\s+/)
    .map((part) => part.trim())
    .filter((part) => part.startsWith('v1,'))
    .map((part) => part.slice('v1,'.length));

  if (candidateSignatures.length === 0) {
    return false;
  }

  const secrets = params.rawSecret
    .split('|')
    .map((s) => s.trim())
    .filter(Boolean);

  for (const secretEntry of secrets) {
    const base64Key = secretEntry.replace(/^(v1,)?whsec_/, '');
    let keyBytes: Buffer;
    try {
      keyBytes = Buffer.from(base64Key, 'base64');
    } catch {
      continue;
    }
    if (keyBytes.length === 0) continue;

    const expectedB64 = createHmac('sha256', keyBytes).update(signedContent, 'utf8').digest('base64');
    const expectedBuf = Buffer.from(expectedB64, 'utf8');

    for (const candidate of candidateSignatures) {
      const candidateBuf = Buffer.from(candidate, 'utf8');
      if (candidateBuf.length === expectedBuf.length && timingSafeEqual(candidateBuf, expectedBuf)) {
        return true;
      }
    }
  }

  return false;
}
