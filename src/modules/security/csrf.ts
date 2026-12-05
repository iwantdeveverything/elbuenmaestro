export interface CsrfValidationResult {
  ok: boolean;
  status?: number;
  error?: string;
}

export function validateJsonMutationRequest(request: Request, url: URL): CsrfValidationResult {
  const contentType = (request.headers.get('content-type') || '').toLowerCase();
  if (!contentType.includes('application/json')) {
    return {
      ok: false,
      status: 415,
      error: 'Content-Type debe ser application/json.',
    };
  }

  const secFetchSite = (request.headers.get('sec-fetch-site') || '').toLowerCase();
  if (secFetchSite === 'cross-site') {
    return {
      ok: false,
      status: 403,
      error: 'Solicitud cross-site bloqueada.',
    };
  }

  const origin = request.headers.get('origin');
  if (origin) {
    if (origin !== url.origin) {
      return {
        ok: false,
        status: 403,
        error: 'Origen de solicitud no permitido.',
      };
    }
    return { ok: true };
  }

  const referer = request.headers.get('referer');
  if (referer) {
    try {
      const refOrigin = new URL(referer).origin;
      if (refOrigin === url.origin) {
        return { ok: true };
      }
    } catch {
      // Fall through to fail-closed error
    }
  }

  return {
    ok: false,
    status: 403,
    error: 'Falta cabecera Origin o Referer válida para verificar la solicitud.',
  };
}
