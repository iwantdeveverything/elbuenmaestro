/**
 * Mexican phone normalization utilities for WhatsApp Cloud API (`521` legacy vs canonical `52`).
 */

/**
 * Extracts canonical 12-digit Mexican WhatsApp digits (`52XXXXXXXXXX`) or generic E.164 digits without `+`.
 * Collapses legacy WhatsApp `521XXXXXXXXXX` (13 digits) and 10-digit local numbers into `52XXXXXXXXXX`.
 */
export function normalizeMxWhatsAppDigits(rawPhone: string): string {
  const digits = rawPhone.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10) {
    return `52${digits}`;
  }
  if (digits.length === 13 && digits.startsWith('521')) {
    return `52${digits.slice(3)}`;
  }
  return digits;
}

/**
 * Formats a phone number into strict E.164 (`+52XXXXXXXXXX` for Mexican numbers).
 */
export function formatE164Mx(rawPhone: string): string {
  const normalized = normalizeMxWhatsAppDigits(rawPhone);
  if (!normalized) return '';
  return `+${normalized}`;
}

/**
 * Compares two phone strings after normalizing Mexican `52` / `521` / 10-digit variants.
 */
export function phonesMatchMx(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const normA = normalizeMxWhatsAppDigits(a);
  const normB = normalizeMxWhatsAppDigits(b);
  return normA.length >= 10 && normA === normB;
}

/**
 * Masks a phone number for safe UI/log display (`+52 •••• 5678`).
 */
export function maskPhoneForDisplay(rawPhone: string): string {
  const digits = normalizeMxWhatsAppDigits(rawPhone);
  if (digits.length < 4) return '••••';
  return `+${digits.slice(0, 2)} •••• ${digits.slice(-4)}`;
}
