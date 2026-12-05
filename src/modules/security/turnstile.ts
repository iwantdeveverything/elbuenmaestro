import { isProductionEnv } from './env.ts';

const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export function getTurnstileSiteKey(): string {
  return (
    (typeof import.meta !== 'undefined' && (import.meta as any).env?.PUBLIC_TURNSTILE_SITE_KEY) ||
    process.env.PUBLIC_TURNSTILE_SITE_KEY ||
    ''
  );
}

function getTurnstileSecretKey(): string {
  return (
    (typeof import.meta !== 'undefined' && (import.meta as any).env?.TURNSTILE_SECRET_KEY) ||
    process.env.TURNSTILE_SECRET_KEY ||
    ''
  );
}

export async function verifyTurnstileToken(
  token: string | undefined | null,
  remoteIp?: string | null
): Promise<{ ok: boolean; error?: string }> {
  const secret = getTurnstileSecretKey().trim();
  if (!secret) {
    if (isProductionEnv()) {
      return { ok: false, error: 'Verificación anti-bot no configurada en el servidor.' };
    }
    return { ok: true };
  }

  if (!token || typeof token !== 'string' || token.trim().length === 0) {
    return { ok: false, error: 'Por favor complete la verificación de seguridad anti-bot.' };
  }

  try {
    const formData = new URLSearchParams();
    formData.set('secret', secret);
    formData.set('response', token.trim());
    if (remoteIp && remoteIp !== 'unknown') {
      formData.set('remoteip', remoteIp);
    }

    const res = await fetch(TURNSTILE_VERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: formData,
    });

    if (!res.ok) {
      return { ok: false, error: 'No se pudo validar la verificación anti-bot.' };
    }

    const data = (await res.json()) as { success?: boolean };
    if (!data.success) {
      return { ok: false, error: 'Verificación anti-bot rechazada. Intente nuevamente.' };
    }

    return { ok: true };
  } catch {
    return { ok: false, error: 'Error al contactar el servicio de verificación anti-bot.' };
  }
}
