import type { CfdiDocument, Company } from '../../shared/types';

export function canManageLibreCarga(role: string | null | undefined) {
  return role === 'OWNER' || role === 'SOCIO';
}

export function canOpenLibreCarga(
  company: Pick<Company, 'libreCargaEnabled'> | null,
  role: string | null | undefined,
  restricted: boolean,
) {
  return !restricted && company?.libreCargaEnabled === true &&
    (canManageLibreCarga(role) || role === 'CONTADOR');
}

// Los folios externos nativos también pueden empezar por LC-. El puente asigna
// el identificador completo al aprobar y el RPC verifica el archivo al descargar.
export function hasLibreCargaPdf(doc?: Pick<CfdiDocument, 'isForeignNoCfdi' | 'uuid' | 'polizaId'> | null) {
  return Boolean(doc?.isForeignNoCfdi && doc.polizaId && /^EXT-LC-[0-9A-F]{64}$/.test(doc.uuid));
}
