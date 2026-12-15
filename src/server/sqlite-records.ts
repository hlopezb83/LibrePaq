import { readRelated, readBreakdown, readGlobal, readWaybill } from '../shared/engine/cfdi-json';
import { extractCfdiFechaPago } from '../shared/xml-utils';
import type { Account, CfdiDocument, CfdiExportacion, Company, FixedAssetRecord, ThirdPartyRecord } from '../shared/types';
import { type CompanyDbRow, type AccountDbRow, type CfdiDbRow, type ThirdPartyDbRow, type FixedAssetDbRow } from './sqlite-rows';

export function mapCompanyRow(r: CompanyDbRow): Company {
  return {
    id: r.id,
    name: r.name,
    rfc: r.rfc,
    regimenFiscal: r.regimen_fiscal,
    codigoPostal: r.codigo_postal,
    maskFormat: r.mask_format,
    currentYear: Number(r.current_year),
    currentPeriod: Number(r.current_period),
    createdAt: r.created_at,
    userId: r.user_id ?? null
  };
}

export function mapAccountRow(r: AccountDbRow): Account {
  return {
    id: r.id,
    companyId: r.company_id,
    code: r.code,
    name: r.name,
    parentCode: r.parent_code,
    type: r.type,
    nature: r.nature,
    level: Number(r.level),
    isAffectable: Boolean(r.is_affectable),
    satGroupCode: r.sat_group_code,
    currency: r.currency,
    initialBalance: Number(r.initial_balance)
  };
}

export function mapCfdiRow(r: CfdiDbRow): CfdiDocument {
  const rawFechaPago = (r as CfdiDbRow & { fecha_pago?: string | null }).fecha_pago;
  const exp = r.exportacion ? String(r.exportacion).trim() : '';
  return {
    id: r.id,
    companyId: r.company_id,
    uuid: r.uuid,
    fecha: r.fecha,
    fechaPago: (rawFechaPago ? String(rawFechaPago).slice(0, 10) : extractCfdiFechaPago(r.xml_raw, r.tipo_comprobante)) ?? null,
    tipoComprobante: r.tipo_comprobante,
    direction: r.direction,
    serie: r.serie,
    folio: r.folio,
    emisorRfc: r.emisor_rfc,
    emisorNombre: r.emisor_nombre,
    receptorRfc: r.receptor_rfc,
    receptorNombre: r.receptor_nombre,
    conceptoPrincipal: r.concepto_principal,
    claveProdServ: r.clave_prod_serv,
    moneda: r.moneda,
    tipoCambio: Number(r.tipo_cambio),
    subtotal: Number(r.subtotal),
    descuento: Number(r.descuento),
    ivaTrasladado: Number(r.iva_trasladado),
    isrRetenido: Number(r.isr_retenido),
    ivaRetenido: Number(r.iva_retenido),
    total: Number(r.total),
    metodoPago: r.metodo_pago,
    formaPago: r.forma_pago,
    usoCfdi: r.uso_cfdi,
    uuidRelacionado: r.uuid_relacionado || null,
    statusSat: r.status_sat,
    polizaId: r.poliza_id,
    polizaFolio: r.poliza_folio || null,
    taxBreakdown: readBreakdown(r.tax_breakdown),
    relatedDocs: readRelated(r.related_docs, r),
    ...(exp && ['01', '02', '03', '04'].includes(exp) ? { exportacion: exp as CfdiExportacion } : {}),
    informacionGlobal: readGlobal(r.informacion_global),
    cartaPorte: readWaybill(r.carta_porte),
    ...(r.tipo_cambio_invalido ? { tipoCambioInvalido: true } : {}),
    xmlRaw: r.xml_raw
  };
}

export function mapThirdPartyRow(r: ThirdPartyDbRow): ThirdPartyRecord {
  return {
    id: r.id,
    companyId: r.company_id,
    rfc: r.rfc,
    nombre: r.nombre,
    rol: r.rol,
    cuentaOperacionCode: r.cuenta_operacion_code,
    cuentaContrapartidaCode: r.cuenta_contrapartida_code,
    tipoTerceroDiot: r.tipo_tercero_diot,
    tipoOperacionDiot: r.tipo_operacion_diot,
    tasaIvaDefault: Number(r.tasa_iva_default) as 16 | 8 | 0,
    estatus69B: r.estatus_69b,
    idFiscal: r.id_fiscal ?? null,
    pais: r.pais ?? null,
    jurisdiccionFiscal: r.jurisdiccion_fiscal ?? null,
    updatedAt: r.updated_at
  };
}

export function mapFixedAssetRow(r: FixedAssetDbRow): FixedAssetRecord {
  return {
    id: r.id,
    companyId: r.company_id,
    codigo: r.codigo,
    nombre: r.nombre,
    categoria: r.categoria,
    fechaAdquisicion: r.fecha_adquisicion,
    cfdiUuid: r.cfdi_uuid,
    montoOriginalInversion: Number(r.monto_original_inversion),
    tasaAnualPct: Number(r.tasa_anual_pct),
    mesesDepreciadosPrevios: Number(r.meses_depreciados_previos),
    inpcAdquisicion: Number(r.inpc_adquisicion),
    inpcMedioPeriodo: Number(r.inpc_medio_periodo),
    cuentaActivoCode: r.cuenta_activo_code,
    cuentaDepAcumCode: r.cuenta_dep_acum_code,
    cuentaGastoDepCode: r.cuenta_gasto_dep_code,
    estatus: r.estatus,
    fechaBaja: r.fecha_baja ?? null,
    precioVenta: r.precio_venta !== undefined && r.precio_venta !== null ? Number(r.precio_venta) : null,
    bajaPolizaId: r.baja_poliza_id ?? null,
    vehicleCapType: r.vehicle_cap_type ?? null,
    createdAt: r.created_at
  };
}
