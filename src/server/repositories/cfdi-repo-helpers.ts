import { db, mapCfdiRow, type CfdiDbRow } from '../connection';
import { getThirdPartiesByCompany, getThirdPartyByRfc } from './third-parties.repo';
import { parseCalendarDate } from '../../shared/date-utils';
import type { CfdiDocument, ThirdPartyRecord } from '../../shared/types';
import type { AutoPolizaOverrides } from '../../shared/accounting-engine';
import { assertPeriodOpen } from './period-locks.repo';

export type CfdiRowExtra = CfdiDbRow & {
  validacion_efos?: string | null;
  es_cancelable?: string | null;
  estatus_cancelacion?: string | null;
  deductible_pct?: number | null;
  is_foreign_no_cfdi?: number | boolean | null;
};

export function mapCfdiRowWithExtras(r: CfdiRowExtra): CfdiDocument {
  const base = mapCfdiRow(r);
  return {
    ...base,
    validacionEfos: r.validacion_efos ? String(r.validacion_efos) : null,
    esCancelable: r.es_cancelable ? String(r.es_cancelable) : null,
    estatusCancelacion: r.estatus_cancelacion ? String(r.estatus_cancelacion) : null,
    deductiblePct:
      r.deductible_pct !== undefined && r.deductible_pct !== null
        ? Number(r.deductible_pct)
        : undefined,
    isForeignNoCfdi: Boolean(r.is_foreign_no_cfdi ?? false)
  };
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
  try {
    const row = db
      .query('SELECT situacion FROM sat_efos_69b WHERE rfc = ? LIMIT 1')
      .get(rfc) as { situacion?: string } | null;
    return row?.situacion ?? null;
  } catch {
    return null;
  }
}
