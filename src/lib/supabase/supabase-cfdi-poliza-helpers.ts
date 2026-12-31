import type { AutoPolizaMovementDraft } from '../../shared/engine/auto-poliza-types';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { CfdiDocument, Efos69BStatus, ThirdPartyRecord } from '../../shared/types';

export interface ThirdPartyBatchEntry {
  rfc?: string;
  nombre?: string;
  idFiscal?: string | null;
  rol?: ThirdPartyRecord['rol'];
  cuentaOperacionCode: string;
  cuentaContrapartidaCode: string;
  estatus69B?: Efos69BStatus;
}

function normalizeCounterpartyName(v?: string | null): string {
  return String(v || '').trim().toUpperCase().replace(/\s+/g, ' ');
}

export function stripUndefinedKeys<T extends object>(obj?: T): Partial<T> {
  if (!obj) return {};
  const result: Partial<T> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      (result as Record<string, unknown>)[k] = v;
    }
  }
  return result;
}

export function mapThirdPartyRowToEntry(row: {
  rfc?: string | null;
  nombre?: string | null;
  id_fiscal?: string | null;
  rol?: string | null;
  cuenta_operacion_code?: string | null;
  cuenta_contrapartida_code?: string | null;
  estatus_69b?: string | null;
}): ThirdPartyBatchEntry {
  return {
    ...(row.rfc ? { rfc: String(row.rfc).trim().toUpperCase() } : {}),
    ...(row.nombre ? { nombre: String(row.nombre).trim() } : {}),
    idFiscal: row.id_fiscal ? String(row.id_fiscal).trim() : null,
    ...(row.rol ? { rol: row.rol as ThirdPartyRecord['rol'] } : {}),
    cuentaOperacionCode: row.cuenta_operacion_code || '',
    cuentaContrapartidaCode: row.cuenta_contrapartida_code || '',
    ...(row.estatus_69b ? { estatus69B: row.estatus_69b as Efos69BStatus } : {})
  };
}

/**
 * Resuelve un tercero evitando colisiones en RFCs genéricos extranjeros (`XEXX010101000`):
 * compara por `(rfc, nombre/idFiscal)` cuando existen múltiples extranjeros.
 */
export function resolveThirdPartyFromCandidates(
  candidates: readonly ThirdPartyBatchEntry[],
  cfdi: Pick<CfdiDocument, 'direction' | 'emisorRfc' | 'receptorRfc' | 'emisorNombre' | 'receptorNombre'>
): ThirdPartyBatchEntry | null {
  if (candidates.length === 0) return null;
  const rfc = (cfdi.direction === 'EMITIDO' ? cfdi.receptorRfc : cfdi.emisorRfc).trim().toUpperCase();
  const cfdiName = normalizeCounterpartyName(
    cfdi.direction === 'EMITIDO' ? cfdi.receptorNombre : cfdi.emisorNombre
  );

  if (candidates.length === 1 && rfc !== 'XEXX010101000') {
    return candidates[0] ?? null;
  }

  if (cfdiName) {
    const exactName = candidates.find((c) => normalizeCounterpartyName(c.nombre) === cfdiName);
    if (exactName) return exactName;

    const byIdFiscal = candidates.find((c) => {
      const fid = normalizeCounterpartyName(c.idFiscal);
      return Boolean(fid) && (cfdiName.includes(fid) || fid === cfdiName);
    });
    if (byIdFiscal) return byIdFiscal;
  }

  if (rfc === 'XEXX010101000') {
    return null;
  }
  return candidates[0] ?? null;
}

export async function fetchThirdPartyForCfdiWithClient(
  client: SupabaseClient,
  cfdi: Pick<CfdiDocument, 'companyId' | 'direction' | 'emisorRfc' | 'receptorRfc' | 'emisorNombre' | 'receptorNombre'>
): Promise<ThirdPartyBatchEntry | null> {
  const counterpartRfc = (
    cfdi.direction === 'EMITIDO' ? cfdi.receptorRfc : cfdi.emisorRfc
  )
    .trim()
    .toUpperCase();
  if (!counterpartRfc) return null;

  const { data } = await client
    .from('third_parties')
    .select('rfc, nombre, id_fiscal, rol, cuenta_operacion_code, cuenta_contrapartida_code, estatus_69b')
    .eq('company_id', cfdi.companyId)
    .eq('rfc', counterpartRfc);

  const rows = Array.isArray(data) ? data : data ? [data] : [];
  const entries = rows.map((r) =>
    mapThirdPartyRowToEntry(r as Parameters<typeof mapThirdPartyRowToEntry>[0])
  );
  return resolveThirdPartyFromCandidates(entries, cfdi);
}

export async function fetchSat69BSituacionByRfcWithClient(
  client: SupabaseClient,
  rfc: string
): Promise<string | null> {
  if (!rfc) return null;
  try {
    const res = await client
      .from('sat_efos_69b')
      .select('situacion')
      .eq('rfc', rfc)
      .limit(1);
    const rawData = (res as { data?: unknown } | null | undefined)?.data;
    const rows = Array.isArray(rawData) ? rawData : rawData ? [rawData] : [];
    const first = rows[0] as { situacion?: string | null } | undefined;
    return first?.situacion ? String(first.situacion).trim().toUpperCase() : null;
  } catch {
    return null;
  }
}

export function autoMovementRow(
  m: AutoPolizaMovementDraft, polizaId: string, idx: number, defaultConcept: string, includeFx = true
) {
  return {
    id: `mov_${polizaId}_${idx + 1}`,
    poliza_id: polizaId,
    account_id: m.accountId,
    account_code: m.accountCode,
    account_name: m.accountName,
    referencia: m.referencia || '',
    concepto: m.concepto || defaultConcept,
    cargo: Number(m.cargo || 0),
    abono: Number(m.abono || 0),
    ...(includeFx && m.cargoMe !== undefined ? { cargo_me: m.cargoMe } : {}),
    ...(includeFx && m.abonoMe !== undefined ? { abono_me: m.abonoMe } : {}),
    ...(includeFx && m.tipoCambio !== undefined ? { tipo_cambio: m.tipoCambio } : {})
  };
}
