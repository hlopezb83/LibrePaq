import type { Account } from '../types';
import type { FiscalAccountRoleKey } from '../sat-constants';

/**
 * Ronda 16 (P0-16): agrupadores SAT de cuentas fiscales, bancarias y de cartera que JAMÁS
 * deben resolverse con un fallback genérico por tipo (`ACTIVO` / `PASIVO` / `GASTOS`).
 * Si el catálogo no tiene una cuenta compatible, se debe lanzar `ACCOUNT_NOT_FOUND`.
 */
export const STRICT_FISCAL_MAJOR_GROUPS: ReadonlySet<string> = new Set([
  '101', '102', '105', '107', '110', '113', '118', '119',
  '201', '205', '208', '209', '211', '213', '216', '701', '702'
]);

interface RoleNameHint {
  /** El nombre de la cuenta debe coincidir para aceptarla cuando hay ambigüedad o máscara de código. */
  include?: RegExp;
  /** Si el nombre coincide, la cuenta pertenece a otro rol del mismo mayor y se descarta. */
  exclude?: RegExp;
}

const IVA_HINT: RoleNameHint = { include: /\biva\b|valor agregado/i, exclude: /\bisr\b|\bieps\b|cedular|local/i };
const IEPS_HINT: RoleNameHint = { include: /\bieps\b|especial sobre produc/i, exclude: /\bisr\b/i };
const ISR_HINT: RoleNameHint = { include: /\bisr\b|renta|sueldo|salari|honorar|asimil|arrend/i, exclude: /\biva\b|\bieps\b/i };
const CAMBIARIA_HINT: RoleNameHint = { include: /cambiari|fluctuaci|tipo de cambio/i };

export const ROLE_NAME_HINTS: Partial<Record<FiscalAccountRoleKey, RoleNameHint>> = {
  BANCO_PRINCIPAL: { include: /banc|cheques|inversi/i, exclude: /caja/i },
  BANCO_SECUNDARIO: { include: /banc|cheques|inversi/i, exclude: /caja/i },
  CLIENTES_NACIONALES: { include: /client/i },
  PROVEEDORES_NACIONALES: { include: /proveed/i },
  ISR_ACREDITABLE_RETENIDO: ISR_HINT,
  ISR_RETENIDO_PENDIENTE_COBRO: ISR_HINT,
  SUBSIDIO_EMPLEO_POR_APLICAR: { include: /subsidio/i },
  IMPUESTOS_LOCALES_RETENIDOS_ACREDITABLES: { include: /local|estatal|cedular/i, exclude: /\biva\b|\bisr\b/i },
  IVA_ACREDITABLE_PAGADO: IVA_HINT,
  IVA_PENDIENTE_PAGO: IVA_HINT,
  IVA_RETENIDO_PENDIENTE_ENTERO: IVA_HINT,
  IVA_TRASLADADO_COBRADO: IVA_HINT,
  IVA_TRASLADADO_NO_COBRADO: IVA_HINT,
  IEPS_TRASLADADO_COBRADO: IEPS_HINT,
  IEPS_TRASLADADO_NO_COBRADO: IEPS_HINT,
  IEPS_ACREDITABLE_PAGADO: IEPS_HINT,
  IEPS_PENDIENTE_PAGO: IEPS_HINT,
  ISR_RETENIDO_POR_PAGAR: ISR_HINT,
  ISR_RETENIDO_SALARIOS: ISR_HINT,
  ISR_RETENIDO_ASIMILADOS: ISR_HINT,
  ISR_RETENIDO_HONORARIOS: ISR_HINT,
  IVA_RETENIDO_POR_PAGAR: IVA_HINT,
  IVA_A_FAVOR: IVA_HINT,
  IVA_ACREDITABLE_RETENIDO: IVA_HINT,
  IVA_RETENIDO_PENDIENTE_COBRO: IVA_HINT,
  OTRAS_CUENTAS_POR_PAGAR: { include: /imss|infonavit|seguridad social|cuotas|retenciones|acreedor/i },
  CUOTAS_PATRONALES_SUA_POR_PAGAR: { include: /imss|infonavit|seguridad social|cuotas|sar|sua/i },
  PROVISION_ISR_POR_PAGAR: ISR_HINT,
  PROVISION_IVA_POR_PAGAR: IVA_HINT,
  COMISIONES_BANCARIAS: { include: /comisi/i },
  UTILIDAD_CAMBIARIA: CAMBIARIA_HINT,
  PERDIDA_CAMBIARIA: CAMBIARIA_HINT
};

export function satMajorOf(satGroupCode: string): string {
  return (satGroupCode || '').trim().slice(0, 3);
}

function firstCodeSegment(code: string): string {
  return (code || '').trim().split(/[-.\s]/)[0] ?? '';
}

/** Coincidencia por agrupador SAT de nivel mayor (`118`, `118.01`, `118.02`...). */
function matchesSatMajor(a: Account, major: string): boolean {
  const sat = (a.satGroupCode || '').trim();
  return sat === major || sat.startsWith(`${major}.`);
}

/** Coincidencia por máscara de código (`118-xx-xxx` o CONTPAQi de 4 dígitos `1180-xxx-xxxx`). */
function matchesCodeMask(a: Account, major: string): boolean {
  const sat = (a.satGroupCode || '').trim();
  if (sat && satMajorOf(sat) !== major) return false;
  const seg = firstCodeSegment(a.code);
  return seg === major || seg === `${major}0`;
}

/**
 * Busca una cuenta afectable compatible con el agrupador mayor del rol, ANTES de cualquier fallback.
 * 1) Por agrupador SAT mayor: se descartan nombres de otro rol (`exclude`) y se prefiere `include`.
 * 2) Por máscara de código (3 ó 4 dígitos): exige coincidencia de nombre cuando el rol tiene pista.
 */
export function findAccountByRoleMajor(
  accounts: readonly Account[],
  roleKey: FiscalAccountRoleKey,
  roleSatGroupCode: string
): Account | undefined {
  const major = satMajorOf(roleSatGroupCode);
  if (major.length !== 3) return undefined;
  const hint = ROLE_NAME_HINTS[roleKey];
  const notExcluded = (a: Account) => !(hint?.exclude && hint.exclude.test(a.name || ''));
  const included = (a: Account) => Boolean(hint?.include && hint.include.test(a.name || ''));

  const bySat = accounts.filter((a) => a.isAffectable && matchesSatMajor(a, major) && notExcluded(a));
  const satPreferred = bySat.find(included);
  if (satPreferred) return satPreferred;

  const byMask = accounts.filter((a) => a.isAffectable && matchesCodeMask(a, major) && notExcluded(a));
  const maskPreferred = byMask.find(included);
  if (maskPreferred) return maskPreferred;

  if (bySat.length > 0) return bySat[0];
  if (!hint?.include && byMask.length > 0) return byMask[0];
  return undefined;
}
