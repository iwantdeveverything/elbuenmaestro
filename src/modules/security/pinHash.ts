import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const SCRYPT_N = 131072; // 2^17 (128 MiB) per OWASP & applied-cryptography standard
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LEN = 32;
const MAX_MEM = 256 * 1024 * 1024;

export function hashPin(pin: string): string {
  const clean = pin.trim();
  if (clean.length < 4 || clean.length > 32) {
    throw new Error('El PIN de acceso debe tener entre 4 y 32 caracteres.');
  }
  const salt = randomBytes(16);
  const derived = scryptSync(clean, salt, KEY_LEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: MAX_MEM,
  });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('hex')}$${derived.toString('hex')}`;
}

export function verifyPinHash(pin: string, storedHash: string): boolean {
  if (!pin || !storedHash || !storedHash.startsWith('scrypt$')) {
    return false;
  }

  const parts = storedHash.split('$');
  if (parts.length !== 6) return false;

  const [, nStr, rStr, pStr, saltHex, expectedHex] = parts;
  const N = Number(nStr);
  const r = Number(rStr);
  const p = Number(pStr);

  if (!Number.isInteger(N) || N < 16384 || !Number.isInteger(r) || r < 1 || !Number.isInteger(p) || p < 1) {
    return false;
  }

  try {
    const salt = Buffer.from(saltHex, 'hex');
    const expected = Buffer.from(expectedHex, 'hex');
    if (salt.byteLength < 16 || expected.byteLength !== KEY_LEN) return false;

    const actual = scryptSync(pin.trim(), salt, expected.byteLength, {
      N,
      r,
      p,
      maxmem: MAX_MEM,
    });

    return actual.byteLength === expected.byteLength && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}
