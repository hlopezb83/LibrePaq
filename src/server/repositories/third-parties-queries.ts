import { db, mapThirdPartyRow, type ThirdPartyDbRow } from '../connection';
import type { ThirdPartyRecord } from '../../shared/types';

export type ThirdPartyFullRow = ThirdPartyDbRow & {
  region_fronteriza?: string | null;
  deductible_pct?: number | null;
  art5_iva_classification?: string | null;
};

export function mapThirdPartyFullRow(r: ThirdPartyFullRow): ThirdPartyRecord {
  const base = mapThirdPartyRow(r);
  const reg = String(r.region_fronteriza ?? 'NORTE').toUpperCase();
  const rawArt5 = r.art5_iva_classification ? String(r.art5_iva_classification).trim().toUpperCase() : '';
  const art5 = rawArt5 === 'GRAVADO' || rawArt5 === 'EXENTO' || rawArt5 === 'MIXTO' ? rawArt5 : undefined;
  return {
    ...base,
    regionFronteriza: reg === 'SUR' ? 'SUR' : 'NORTE',
    deductiblePct: r.deductible_pct !== undefined && r.deductible_pct !== null ? Number(r.deductible_pct) : 100,
    ...(art5 ? { art5IvaClassification: art5 } : {})
  };
}

export function thirdPartyRows(companyId: string): ThirdPartyFullRow[] {
  return db
    .query<ThirdPartyFullRow, [string]>('SELECT * FROM third_parties WHERE company_id = ? ORDER BY rol DESC, nombre ASC')
    .all(companyId);
}

export function getThirdPartiesByCompany(companyId: string): ThirdPartyRecord[] {
  return thirdPartyRows(companyId).map(mapThirdPartyFullRow);
}

export function getThirdPartyByRfc(companyId: string, rfc: string): ThirdPartyRecord | null {
  const row = db
    .query('SELECT * FROM third_parties WHERE company_id = ? AND rfc = ?')
    .get(companyId, rfc.trim().toUpperCase()) as ThirdPartyFullRow | null;
  return row ? mapThirdPartyFullRow(row) : null;
}
