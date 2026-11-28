import { db, mapCfdiRow, type CfdiDbRow } from '../connection';
import { getThirdPartiesByCompany, getThirdPartyByRfc } from './third-parties.repo';
import { parseCalendarDate } from '../../shared/date-utils';
import { checkCfdi69BBlock } from '../../shared/engine/auto-poliza-batch';
import { normalizeRfc69BKey } from '../../shared/sat-69b';
import type { CfdiCartaPorte, CfdiDocument, CfdiExportacion, CfdiInformacionGlobal, ThirdPartyRecord } from '../../shared/types';
import type { AutoPolizaOverrides } from '../../shared/accounting-engine';
import { assertPeriodOpen } from './period-locks.repo';

function parseOptionalJson<T>(raw: unknown): T | null {
  if (raw == null) return null;
  if (typeof raw === 'object') return raw as T;
  if (typeof raw !== 'string' || raw.trim().length === 0) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export type CfdiRowExtra = CfdiDbRow & {
  validacion_efos?: string | null;
  es_cancelable?: string | null;
  estatus_cancelacion?: string | null;
  deductible_pct?: number | null;
  art5_iva_classification?: string | null;
  is_foreign_no_cfdi?: number | boolean | null;
  exportacion?: string | null;
  informacion_global?: string | null;
  carta_porte?: string | null;
  tipo_cambio_invalido?: number | boolean | null;
};

export function mapCfdiRowWithExtras(r: CfdiRowExtra): CfdiDocument {
  const base = mapCfdiRow(r);
  const exp = r.exportacion ? String(r.exportacion).trim() : '';
  const rawArt5 = r.art5_iva_classification ? String(r.art5_iva_classification).trim().toUpperCase() : '';
  const art5IvaClassification =
    rawArt5 === 'GRAVADO' || rawArt5 === 'EXENTO' || rawArt5 === 'MIXTO' ? rawArt5 : undefined;
  return {
    ...base,
    validacionEfos: r.validacion_efos ? String(r.validacion_efos) : null,
    esCancelable: r.es_cancelable ? String(r.es_cancelable) : null,
    estatusCancelacion: r.estatus_cancelacion ? String(r.estatus_cancelacion) : null,
    deductiblePct:
      r.deductible_pct !== undefined && r.deductible_pct !== null
        ? Number(r.deductible_pct)
        : undefined,
    ...(art5IvaClassification ? { art5IvaClassification } : {}),
    isForeignNoCfdi: Boolean(r.is_foreign_no_cfdi ?? false),
    ...(exp && ['01', '02', '03', '04'].includes(exp) ? { exportacion: exp as CfdiExportacion } : {}),
    informacionGlobal: parseOptionalJson<CfdiInformacionGlobal>(r.informacion_global),
    cartaPorte: parseOptionalJson<CfdiCartaPorte>(r.carta_porte),
    ...(r.tipo_cambio_invalido ? { tipoCambioInvalido: true } : {})
  } as CfdiDocument;
}

export function deleteCfdiRecordHelper(cfdiId: string): {
  found: boolean;
  hasPoliza: boolean;
  deleted: boolean;
} {
  const row = db
    .query('SELECT id, company_id, fecha, fecha_pago, tipo_comprobante, poliza_id FROM cfdi_documents WHERE id = ?')
    .get(cfdiId) as {
      id: string;
      company_id: string;
      fecha: string;
      fecha_pago?: string | null;
      tipo_comprobante?: string | null;
      poliza_id: string | null;
    } | null;

  if (!row) return { found: false, hasPoliza: false, deleted: false };
  if (row.poliza_id) return { found: true, hasPoliza: true, deleted: false };

  const effectiveDate =
    (row.tipo_comprobante === 'P' || row.tipo_comprobante === 'N') && row.fecha_pago
      ? row.fecha_pago
      : row.fecha;
  const now = new Date();
  const { year, month: period } = parseCalendarDate(
    effectiveDate,
    now.getFullYear(),
    now.getMonth() + 1
  );
  assertPeriodOpen(row.company_id, year, period);

  const res = db.prepare('DELETE FROM cfdi_documents WHERE id = ?').run(cfdiId);
  return { found: true, hasPoliza: false, deleted: res.changes > 0 };
}

function normalizeName(v?: string | null): string {
  return String(v || '').trim().toUpperCase().replace(/\s+/g, ' ');
}

export function stripUndefinedAutoPolizaOverrides(
  overrides?: AutoPolizaOverrides
): Partial<AutoPolizaOverrides> {
  if (!overrides) return {};
  const clean: Partial<AutoPolizaOverrides> = {};
  for (const [k, v] of Object.entries(overrides)) {
    if (v !== undefined) {
      (clean as Record<string, unknown>)[k] = v;
    }
  }
  return clean;
}

export function resolveLocalThirdPartyForCfdi(
  companyId: string,
  cfdi: Pick<CfdiDocument, 'direction' | 'emisorRfc' | 'receptorRfc' | 'emisorNombre' | 'receptorNombre'>
): ThirdPartyRecord | null {
  const rfc = (cfdi.direction === 'RECIBIDO' ? cfdi.emisorRfc : cfdi.receptorRfc).trim().toUpperCase();
  if (!rfc) return null;
  if (rfc !== 'XEXX010101000') {
    return getThirdPartyByRfc(companyId, rfc);
  }
  const all = getThirdPartiesByCompany(companyId).filter(
    (tp) => tp.rfc.trim().toUpperCase() === rfc
  );
  if (all.length === 0) return null;
  const cfdiName = normalizeName(cfdi.direction === 'RECIBIDO' ? cfdi.emisorNombre : cfdi.receptorNombre);
  if (cfdiName) {
    const exact = all.find((tp) => normalizeName(tp.nombre) === cfdiName);
    if (exact) return exact;
    const byFiscal = all.find((tp) => {
      const fid = normalizeName(tp.idFiscal);
      return Boolean(fid) && (cfdiName.includes(fid) || fid === cfdiName);
    });
    if (byFiscal) return byFiscal;
  }
  return null;
}

export function getLocalSat69BSituacion(rfc: string): string | null {
  const key = normalizeRfc69BKey(rfc);
  if (!key) return null;
  try {
    const row = db
      .query('SELECT situacion FROM sat_efos_69b WHERE rfc = ? LIMIT 1')
      .get(key) as { situacion?: string } | null;
    return row?.situacion ?? null;
  } catch {
    return null;
  }
}

/**
 * Art. 69-B CFF: DEFINITIVO siempre bloquea; PRESUNTO solo se omite con `allowEfos69B: true`;
 * EMITIDO nunca bloquea. Lanza `EFOS_69B_BLOCKED` si corresponde.
 */
export function assertLocalCfdi69BAllowed(
  cfdi: CfdiDocument,
  localThirdParty: ThirdPartyRecord | null | undefined,
  overrides?: AutoPolizaOverrides
): void {
  const overrideTp69B = (overrides?.thirdParty as { estatus69B?: string } | null | undefined)?.estatus69B;
  const rfc = (cfdi.direction === 'RECIBIDO' ? cfdi.emisorRfc : cfdi.receptorRfc).trim().toUpperCase();
  const efos = checkCfdi69BBlock(
    cfdi,
    overrideTp69B ?? localThirdParty?.estatus69B,
    cfdi.direction === 'EMITIDO' ? null : getLocalSat69BSituacion(rfc),
    { allowEfos69B: overrides?.allowEfos69B === true }
  );
  if (efos.isBlocked) throw new Error(efos.reason);
}

