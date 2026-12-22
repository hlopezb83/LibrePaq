import type { Efos69BStatus, FixedAssetCategory, FixedAssetRecord, ThirdPartyRecord } from '../../shared/types';

export type ThirdPartyWithBackupAliases = ThirdPartyRecord & {
  deductiblePct?: number;
  estatus69b?: Efos69BStatus;
  art5IvaClassification?: 'GRAVADO' | 'EXENTO' | 'MIXTO' | null;
};

export function mapSupabaseThirdParty(t: Record<string, unknown>): ThirdPartyWithBackupAliases {
  const estatus = (t.estatus_69b || t.estatus69B || t.estatus69b || 'LIMPIO') as Efos69BStatus;
  const rawRegion = String(t.region_fronteriza ?? t.regionFronteriza ?? 'NORTE').toUpperCase();
  const rawArt5 = String(t.art5_iva_classification ?? t.art5IvaClassification ?? '').trim().toUpperCase();
  const art5 = rawArt5 === 'GRAVADO' || rawArt5 === 'EXENTO' || rawArt5 === 'MIXTO' ? rawArt5 : undefined;
  return {
    id: String(t.id),
    companyId: String(t.company_id),
    rfc: String(t.rfc),
    nombre: String(t.nombre),
    rol: (t.rol as 'PROVEEDOR' | 'CLIENTE' | 'AMBOS') || 'PROVEEDOR',
    cuentaOperacionCode: String(t.cuenta_operacion_code || '201-01-001'),
    cuentaContrapartidaCode: String(t.cuenta_contrapartida_code || '601-01-001'),
    tipoTerceroDiot: ((t.tipo_tercero_diot as '04' | '05' | '15') || '04'),
    tipoOperacionDiot: (t.tipo_operacion_diot as ThirdPartyRecord['tipoOperacionDiot']) || '85',
    tasaIvaDefault: (t.tasa_iva_default === 8 ? 8 : t.tasa_iva_default === 0 ? 0 : 16) as 16 | 8 | 0,
    regionFronteriza: rawRegion === 'SUR' ? 'SUR' : 'NORTE',
    deductiblePct: Number(t.deductible_pct ?? t.deductiblePct ?? 100),
    ...(art5 ? { art5IvaClassification: art5 } : {}),
    estatus69B: estatus,
    estatus69b: estatus,
    idFiscal: t.id_fiscal ? String(t.id_fiscal) : (t.idFiscal ? String(t.idFiscal) : null),
    pais: t.pais ? String(t.pais) : null,
    jurisdiccionFiscal: t.jurisdiccion_fiscal ? String(t.jurisdiccion_fiscal) : (t.jurisdiccionFiscal ? String(t.jurisdiccionFiscal) : null),
    updatedAt: String(t.updated_at || new Date().toISOString())
  };
}

export function mapSupabaseFixedAsset(f: Record<string, unknown>): FixedAssetRecord {
  return {
    id: String(f.id),
    companyId: String(f.company_id),
    codigo: String(f.codigo),
    nombre: String(f.nombre),
    categoria: (f.categoria as FixedAssetCategory) || 'COMPUTO_30',
    fechaAdquisicion: String(f.fecha_adquisicion),
    cfdiUuid: f.cfdi_uuid ? String(f.cfdi_uuid) : null,
    montoOriginalInversion: Number(f.monto_original_inversion || 0),
    tasaAnualPct: Number(f.tasa_anual_pct || 10),
    mesesDepreciadosPrevios: Number(f.meses_depreciados_previos || 0),
    inpcAdquisicion: Number(f.inpc_adquisicion || 138),
    inpcMedioPeriodo: Number(f.inpc_medio_periodo || 138),
    cuentaActivoCode: String(f.cuenta_activo_code || '156-01-001'),
    cuentaDepAcumCode: String(f.cuenta_dep_acum_code || '171-01-001'),
    cuentaGastoDepCode: String(f.cuenta_gasto_dep_code || '601-01-006'),
    estatus: (f.estatus as 'ACTIVO' | 'BAJA' | 'TOTALMENTE_DEPRECIADO') || 'ACTIVO',
    fechaBaja: f.fecha_baja ? String(f.fecha_baja).slice(0, 10) : null,
    precioVenta: f.precio_venta !== undefined && f.precio_venta !== null ? Number(f.precio_venta) : null,
    bajaPolizaId: f.baja_poliza_id ? String(f.baja_poliza_id) : null,
    vehicleCapType: f.vehicle_cap_type ? String(f.vehicle_cap_type) : null,
    createdAt: String(f.created_at || new Date().toISOString())
  };
}
