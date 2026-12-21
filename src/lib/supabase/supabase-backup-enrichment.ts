import { readRows } from './validated-rows';
import type { CfdiDocument, FixedAssetRecord, Poliza, ThirdPartyRecord } from '../../shared/types';

export function enrichBackupSupabaseCfdi(
  cfdi: CfdiDocument,
  raw: Record<string, unknown>
): CfdiDocument {
  return {
    ...cfdi,
    // La copia debe conservar el instante, aunque el listado muestre el día fiscal.
    fecha: typeof raw.fecha === 'string' ? raw.fecha : cfdi.fecha,
    validacionEfos: raw.validacion_efos ? String(raw.validacion_efos) : null,
    esCancelable: raw.es_cancelable ? String(raw.es_cancelable) : null,
    estatusCancelacion: raw.estatus_cancelacion ? String(raw.estatus_cancelacion) : null,
    deductiblePct: Number(raw.deductible_pct ?? cfdi.deductiblePct ?? 100),
    isForeignNoCfdi: Boolean(raw.is_foreign_no_cfdi ?? cfdi.isForeignNoCfdi ?? false)
  };
}

export function enrichBackupSupabasePoliza(
  poliza: Poliza,
  rawMovements: unknown
): Poliza {
  const movRows = readRows(rawMovements ?? []);
  const byId = new Map(movRows.map((m) => [String(m.id ?? ''), m]));
  return {
    ...poliza,
    movements: poliza.movements.map((m) => {
      const r = byId.get(m.id);
      if (!r) return m;
      return {
        ...m,
        paymentMethodSat: r.payment_method_sat ? String(r.payment_method_sat) : null,
        bankCodeOri: r.bank_code_ori ? String(r.bank_code_ori) : null,
        accountOri: r.account_ori ? String(r.account_ori) : null,
        bankCodeDest: r.bank_code_dest ? String(r.bank_code_dest) : null,
        accountDest: r.account_dest ? String(r.account_dest) : null,
        beneficiaryName: r.beneficiary_name ? String(r.beneficiary_name) : null,
        beneficiaryRfc: r.beneficiary_rfc ? String(r.beneficiary_rfc) : null,
        chequeNum: r.cheque_num ? String(r.cheque_num) : null,
        businessSegmentId: r.business_segment_id ? String(r.business_segment_id) : null
      };
    })
  };
}

export function enrichBackupSupabaseThirdParty(
  tp: ThirdPartyRecord,
  raw: Record<string, unknown>
): ThirdPartyRecord {
  const rawRegion = String(raw.region_fronteriza ?? tp.regionFronteriza ?? 'NORTE').toUpperCase();
  return {
    ...tp,
    regionFronteriza: rawRegion === 'SUR' ? 'SUR' : 'NORTE',
    deductiblePct: Math.round(Number(raw.deductible_pct ?? tp.deductiblePct ?? 100))
  };
}

export function enrichBackupSupabaseFixedAsset(
  fa: FixedAssetRecord,
  raw: Record<string, unknown>
): FixedAssetRecord {
  return {
    ...fa,
    fechaBaja: raw.fecha_baja ? String(raw.fecha_baja).slice(0, 10) : null,
    precioVenta: raw.precio_venta != null ? Number(raw.precio_venta) : null,
    bajaPolizaId: raw.baja_poliza_id ? String(raw.baja_poliza_id) : null,
    vehicleCapType: raw.vehicle_cap_type ? String(raw.vehicle_cap_type) : null
  };
}
