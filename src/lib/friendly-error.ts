/**
 * Traduce errores técnicos (red, PostgREST, RLS, JWT, timeouts) a mensajes claros
 * en español contable mexicano sin exponer JSON, trazas ni códigos internos.
 */

const DEFAULT_FALLBACK = 'Ocurrió un error inesperado. Intenta de nuevo en unos momentos.';

interface ErrorLike {
  message?: unknown;
  details?: unknown;
  hint?: unknown;
  code?: unknown;
  status?: unknown;
  name?: unknown;
}

function extractErrorParts(err: unknown): { message: string; code: string; status: number | null; name: string } {
  if (typeof err === 'string') {
    return { message: err.trim(), code: '', status: null, name: '' };
  }
  if (err instanceof Error) {
    const extra = err as Error & ErrorLike;
    return {
      message: typeof err.message === 'string' ? err.message.trim() : '',
      code: typeof extra.code === 'string' ? extra.code.trim() : '',
      status: typeof extra.status === 'number' ? extra.status : null,
      name: typeof err.name === 'string' ? err.name.trim() : ''
    };
  }
  if (typeof err === 'object' && err !== null) {
    const obj = err as ErrorLike;
    const message =
      typeof obj.message === 'string'
        ? obj.message.trim()
        : typeof obj.details === 'string'
          ? obj.details.trim()
          : '';
    return {
      message,
      code: typeof obj.code === 'string' ? obj.code.trim() : '',
      status: typeof obj.status === 'number' ? obj.status : null,
      name: typeof obj.name === 'string' ? obj.name.trim() : ''
    };
  }
  return { message: '', code: '', status: null, name: '' };
}

function looksTechnical(message: string): boolean {
  if (!message || message.length > 180) return true;
  if (/^\s*[\[{]/.test(message)) return true;
  return /(pgrst|sqlstate|err_|stack|at\s+\w+\s*\(|select\s+|insert\s+|update\s+|delete\s+|violates\s+|relation\s+"|column\s+")/i.test(
    message
  );
}

/**
 * Convierte cualquier error capturado en un mensaje amigable para el usuario final.
 */
export function toFriendlyErrorMessage(err: unknown, fallback = DEFAULT_FALLBACK): string {
  const { message, code, status, name } = extractErrorParts(err);
  const haystack = `${name} ${code} ${status ?? ''} ${message}`.toLowerCase();

  if (/periodo_bloqueado|period_locked|periodo cerrado/.test(haystack)) {
    return 'El periodo fiscal está cerrado ante el SAT. Reábrelo en Ajustes para realizar cambios.';
  }

  if (/quota_exceeded|cupo mensual|límite mensual de cfdis/.test(haystack)) {
    return 'Alcanzaste el límite mensual de comprobantes de tu plan. Amplía tu cuota para continuar.';
  }

  if (/fiel_invalid|err_ossl_pem|bad decrypt|fiel_decryption_failed|e\.firma inválida/.test(haystack)) {
    return 'La e.firma (.cer/.key) o su contraseña son incorrectas o están dañadas. Verifica tus archivos.';
  }

  if (/\bsat\s*300\b|codigoestadosolicitud="300"|autenticación inválida/.test(haystack)) {
    return 'SAT 300: Error de autenticación con la e.firma ante el SAT. Verifica la vigencia de tu certificado.';
  }

  if (/\bsat\s*301\b|codigoestadosolicitud="301"|xml mal formado/.test(haystack)) {
    return 'SAT 301: El SAT rechazó la solicitud por formato o rango de fechas inválido.';
  }

  if (/\bsat\s*5001\b|codigoestadosolicitud="5001"|agotado las solicitudes/.test(haystack)) {
    return 'SAT 5001: Se alcanzó el límite diario de solicitudes en el Web Service del SAT. Intenta más tarde.';
  }

  if (/\bsat\s*5004\b|codigoestadosolicitud="5004"|no se encontró la información/.test(haystack)) {
    return 'SAT 5004: El SAT no encontró comprobantes o la solicitud venció en sus servidores.';
  }

  if (
    /failed to fetch|networkerror|network request failed|err_network|load failed|econnrefused|enotfound|offline/.test(
      haystack
    )
  ) {
    return 'No hay conexión con el servidor. Verifica tu internet e intenta de nuevo.';
  }

  if (
    status === 504 ||
    /timeout|timed out|aborterror|etimedout|gateway timeout/.test(haystack)
  ) {
    return 'La operación tardó demasiado en responder. Intenta de nuevo.';
  }

  if (
    status === 401 ||
    /pgrst301|jwt|token expired|invalid token|refresh_token|session_not_found|not authenticated|unauthorized/.test(
      haystack
    )
  ) {
    return 'Tu sesión expiró o no es válida. Vuelve a iniciar sesión para continuar.';
  }

  if (
    status === 403 ||
    code === '42501' ||
    /row-level security|\brls\b|permission denied|insufficient_privilege|forbidden/.test(haystack)
  ) {
    return 'No tienes permisos para realizar esta acción en la empresa seleccionada.';
  }

  if (code === '23505' || /duplicate key|unique constraint|already exists/.test(haystack)) {
    return 'Ya existe un registro con esos mismos datos (folio, RFC o clave).';
  }

  if (code === '23503' || /foreign key|still referenced/.test(haystack)) {
    return 'No se puede modificar o eliminar porque está vinculado a otros movimientos contables.';
  }

  if (status === 404 || /pgrst116|0 rows|not found/.test(haystack)) {
    return 'No se encontró el registro solicitado o fue eliminado.';
  }

  if (
    status === 400 ||
    code === '22P02' ||
    code === '23514' ||
    code === '23502' ||
    /pgrst|invalid input syntax|check constraint|null value in column/.test(haystack)
  ) {
    return 'Los datos enviados no tienen el formato esperado. Revisa los campos e intenta de nuevo.';
  }

  if (status === 429 || /too many requests|rate limit/.test(haystack)) {
    return 'Demasiadas solicitudes en poco tiempo. Espera unos segundos e intenta de nuevo.';
  }

  if (
    (status !== null && status >= 500) ||
    /internal server error|service unavailable|bad gateway/.test(haystack)
  ) {
    return 'El servicio no está disponible temporalmente. Intenta de nuevo en unos minutos.';
  }

  if (message && !looksTechnical(message)) {
    return message;
  }

  return fallback;
}
