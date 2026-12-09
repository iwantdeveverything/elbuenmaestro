export const MAX_EVIDENCE_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MiB
export const MAX_SIGNATURE_IMAGE_BYTES = 256 * 1024; // 256 KiB

const DATA_IMAGE_RE = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\s]+)$/;

export interface ValidatedImage {
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  extension: 'png' | 'jpg' | 'webp';
  buffer: Buffer;
}

function hasValidMagicBytes(buffer: Buffer, mimeType: string): boolean {
  if (mimeType === 'image/png') {
    // PNG 8-byte signature: 89 50 4E 47 0D 0A 1A 0A
    return (
      buffer.byteLength >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    );
  }

  if (mimeType === 'image/jpeg') {
    // JPEG SOI marker: FF D8 FF
    return buffer.byteLength >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }

  if (mimeType === 'image/webp') {
    // RIFF....WEBP
    return (
      buffer.byteLength >= 12 &&
      buffer[0] === 0x52 &&
      buffer[1] === 0x49 &&
      buffer[2] === 0x46 &&
      buffer[3] === 0x46 &&
      buffer[8] === 0x57 &&
      buffer[9] === 0x45 &&
      buffer[10] === 0x42 &&
      buffer[11] === 0x50
    );
  }

  return false;
}

export function validateImageBuffer(
  rawBuffer: Uint8Array | Buffer,
  mimeType: string,
  maxBytes = MAX_EVIDENCE_IMAGE_BYTES
): ValidatedImage {
  const normalizedMime = mimeType.split(';')[0].trim().toLowerCase();
  if (
    normalizedMime !== 'image/png' &&
    normalizedMime !== 'image/jpeg' &&
    normalizedMime !== 'image/webp'
  ) {
    throw new Error('Formato de imagen no permitido. Suba únicamente PNG, JPG o WebP.');
  }

  const buffer = Buffer.isBuffer(rawBuffer) ? rawBuffer : Buffer.from(rawBuffer);
  if (buffer.byteLength === 0 || buffer.byteLength > maxBytes) {
    throw new Error(`La imagen excede el tamaño máximo permitido (${Math.round(maxBytes / 1024)} KB).`);
  }

  if (!hasValidMagicBytes(buffer, normalizedMime)) {
    throw new Error('El contenido binario de la imagen no coincide con un archivo PNG, JPG o WebP válido.');
  }

  const extension =
    normalizedMime === 'image/png' ? 'png' : normalizedMime === 'image/webp' ? 'webp' : 'jpg';
  return {
    mimeType: normalizedMime as ValidatedImage['mimeType'],
    extension,
    buffer,
  };
}

export function validateImageDataUrl(
  dataUrl: string,
  maxBytes = MAX_EVIDENCE_IMAGE_BYTES
): ValidatedImage {
  if (!dataUrl || typeof dataUrl !== 'string') {
    throw new Error('Imagen requerida en formato válido (PNG, JPG o WebP).');
  }

  const match = dataUrl.trim().match(DATA_IMAGE_RE);
  if (!match) {
    throw new Error('Formato de imagen no permitido. Suba únicamente PNG, JPG o WebP.');
  }

  const mimeType = match[1] as ValidatedImage['mimeType'];
  const base64Body = match[2].replace(/\s+/g, '');

  // Pre-check approximate length before allocating large buffers
  if (base64Body.length === 0 || Math.floor((base64Body.length * 3) / 4) > maxBytes) {
    throw new Error(`La imagen excede el tamaño máximo permitido (${Math.round(maxBytes / 1024)} KB).`);
  }

  const buffer = Buffer.from(base64Body, 'base64');
  return validateImageBuffer(buffer, mimeType, maxBytes);
}

export function validateSignatureDataUrl(sigData: string): string {
  const validated = validateImageDataUrl(sigData, MAX_SIGNATURE_IMAGE_BYTES);
  if (validated.mimeType !== 'image/png') {
    throw new Error('La firma digital debe enviarse en formato PNG válido.');
  }
  return sigData.trim();
}
