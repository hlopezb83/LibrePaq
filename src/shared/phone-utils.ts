/**
 * Utilidades puras para normalización, formato visual y enlaces WhatsApp (`wa.me`)
 * sin dependencias de navegador ni React.
 */

export const LIBREPAQ_SUPPORT_WHATSAPP = '528116362252';

export interface CountryDialCodeOption {
  code: string;
  label: string;
  placeholder: string;
  expectedLocalDigits: string;
}

export const WHATSAPP_COUNTRY_CODES: readonly CountryDialCodeOption[] = [
  { code: '52', label: 'MX +52', placeholder: '81 1234 5678', expectedLocalDigits: '10 dígitos' },
  { code: '1', label: 'US/CA +1', placeholder: '512 555 0199', expectedLocalDigits: '10 dígitos' },
  { code: '34', label: 'ES +34', placeholder: '612 345 678', expectedLocalDigits: '9 dígitos' },
  { code: '57', label: 'CO +57', placeholder: '300 123 4567', expectedLocalDigits: '10 dígitos' }
] as const;

/**
 * Limpia y normaliza un teléfono para WhatsApp (`10..15` dígitos internacionales sin `+`).
 * En México (`52`), acepta 10 dígitos nacionales o prefijos `52` / `521` legacy.
 */
export function normalizeWhatsAppPhone(raw: string, countryCode = '52'): string | null {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return null;
  const cleanCc = countryCode.replace(/\D/g, '') || '52';

  if (cleanCc === '52') {
    if (digits.length === 10) return `52${digits}`;
    if (digits.length === 12 && digits.startsWith('52')) return digits;
    if (digits.length === 13 && digits.startsWith('521')) return `52${digits.slice(3)}`;
    if (digits.length >= 11 && digits.length <= 15 && !digits.startsWith('52')) return digits;
    return null;
  }

  if (cleanCc === '1') {
    if (digits.length === 10) return `1${digits}`;
    if (digits.length === 11 && digits.startsWith('1')) return digits;
    if (digits.length >= 10 && digits.length <= 15) return digits;
    return null;
  }

  if (digits.startsWith(cleanCc) && digits.length >= 10 && digits.length <= 15) {
    return digits;
  }
  const combined = `${cleanCc}${digits}`;
  return combined.length >= 10 && combined.length <= 15 ? combined : null;
}

/**
 * Extrae el código de país y dígitos locales editables a partir de un número normalizado.
 */
export function splitWhatsAppPhoneForInput(normalized?: string | null): {
  countryCode: string;
  localDigits: string;
} {
  const digits = (normalized || '').replace(/\D/g, '');
  if (!digits) return { countryCode: '52', localDigits: '' };
  if (digits.startsWith('52') && digits.length === 12) {
    return { countryCode: '52', localDigits: digits.slice(2) };
  }
  if (digits.startsWith('1') && digits.length === 11) {
    return { countryCode: '1', localDigits: digits.slice(1) };
  }
  if (digits.startsWith('34') && digits.length === 11) {
    return { countryCode: '34', localDigits: digits.slice(2) };
  }
  if (digits.startsWith('57') && digits.length === 12) {
    return { countryCode: '57', localDigits: digits.slice(2) };
  }
  return { countryCode: '52', localDigits: digits };
}

/** Formatea un número WhatsApp normalizado de manera legible (ej. `+52 81 1636 2252`). */
export function formatWhatsAppPhoneDisplay(phone?: string | null): string {
  const digits = (phone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('52') && digits.length === 12) {
    const local = digits.slice(2);
    return `+52 ${local.slice(0, 2)} ${local.slice(2, 6)} ${local.slice(6)}`;
  }
  if (digits.startsWith('1') && digits.length === 11) {
    const local = digits.slice(1);
    return `+1 (${local.slice(0, 3)}) ${local.slice(3, 6)}-${local.slice(6)}`;
  }
  return `+${digits}`;
}

/** Genera un enlace directo `https://wa.me/<digits>?text=...` seguro. */
export function buildWhatsAppChatUrl(phone: string, prefillText?: string): string {
  const digits = phone.replace(/\D/g, '');
  if (!digits) return '';
  const query = prefillText?.trim() ? `?text=${encodeURIComponent(prefillText.trim())}` : '';
  return `https://wa.me/${digits}${query}`;
}

/**
 * Construye el mensaje prellenado para que SuperAdmin contacte a un usuario por WhatsApp en 1 clic.
 */
export function buildAdminUserWhatsAppUrl(params: {
  phone: string;
  fullName?: string | null;
  email?: string | null;
  companiesCount?: number;
  helpRequested?: boolean;
}): string {
  const firstName = (params.fullName || '').trim().split(/\s+/)[0] || 'hola';
  const emailHint = params.email ? ` (${params.email})` : '';
  const noCompanies = (params.companiesCount ?? 0) === 0;

  let text: string;
  if (params.helpRequested || noCompanies) {
    text = `Hola ${firstName}, soy Héctor de LibrePaq Pro. Vi que creaste tu cuenta${emailHint} y todavía no terminas de configurar tu empresa. ¿Te ayudo en 5 min a dar de alta tu primer RFC o migrar tu catálogo de CONTPAQi?`;
  } else {
    text = `Hola ${firstName}, soy Héctor de LibrePaq Pro. ¿Cómo te ha ido con tus empresas${emailHint}? Si necesitas apoyo con XMLs del SAT, pólizas o reportes NIF, escríbeme por aquí.`;
  }

  return buildWhatsAppChatUrl(params.phone, text);
}

/** Construye enlace `wa.me` inverso hacia LibrePaq cuando el usuario prefiere escribir primero. */
export function buildInboundSupportWhatsAppUrl(params: {
  email?: string | null;
  fullName?: string | null;
  contextLabel?: string;
}): string {
  const userTag = params.email || params.fullName || 'nuevo usuario';
  const ctx = params.contextLabel ? ` (${params.contextLabel})` : '';
  const text = `Hola equipo LibrePaq Pro, soy ${userTag}${ctx} y quiero ayuda rápida para configurar mi empresa / migrar de CONTPAQi.`;
  return buildWhatsAppChatUrl(LIBREPAQ_SUPPORT_WHATSAPP, text);
}
