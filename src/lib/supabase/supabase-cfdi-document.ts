import { readRelated, readBreakdown, readGlobal, readWaybill } from '../../shared/engine/cfdi-json';
import { cfdiCalendarDay } from '../../shared/date-utils';
import { resolveCfdiPaymentDate } from '../../shared/xml-utils';
import type { CfdiDocument, CfdiExportacion } from '../../shared/types';

export type PolizaSummaryLookup = Map<string, { tipo?: string; folio?: number }>;

/**
 * Mapea una fila cruda de `cfdi_documents` a un objeto de dominio `CfdiDocument`,
 * resolviendo `polizaFolio` desde join embebido o lookup separado.
 */
export function mapSupabaseCfdi(
  row: Record<string, unknown>,
  polizaLookup?: PolizaSummaryLookup
): CfdiDocument {
  const rowPolizaId = row.poliza_id ? String(row.poliza_id) : null;
  const polizasJoin =
    (row.polizas as { tipo?: string; folio?: number } | null | undefined) ||
    (rowPolizaId ? polizaLookup?.get(rowPolizaId) : undefined);
  const polizaFolio = polizasJoin
    ? `${polizasJoin.tipo || ''}-${polizasJoin.folio || ''}`
    : row.poliza_folio
      ? String(row.poliza_folio)
      : null;

  const exp = row.exportacion ? String(row.exportacion).trim() : '';
  const rawArt5 = row.art5_iva_classification ? String(row.art5_iva_classification).trim().toUpperCase() : '';
  const art5IvaClassification =
    rawArt5 === 'GRAVADO' || rawArt5 === 'EXENTO' || rawArt5 === 'MIXTO' ? rawArt5 : undefined;

  return {
    id: String(row.id),
    companyId: String(row.company_id),
    uuid: String(row.uuid),
    fecha: cfdiCalendarDay(String(row.fecha ?? '')),
    fechaPago: resolveCfdiPaymentDate(row),
    tipoComprobante: (row.tipo_comprobante as 'I' | 'E' | 'P' | 'N') || 'I',
    direction: (row.direction as 'EMITIDO' | 'RECIBIDO') || 'EMITIDO',
    serie: String(row.serie || ''),
    folio: String(row.folio || ''),
    emisorRfc: String(row.emisor_rfc || ''),
    emisorNombre: String(row.emisor_nombre || ''),
    receptorRfc: String(row.receptor_rfc || ''),
    receptorNombre: String(row.receptor_nombre || ''),
    conceptoPrincipal: String(row.concepto_principal || ''),
    claveProdServ: String(row.clave_prod_serv || '01010101'),
    moneda: (row.moneda as 'MXN' | 'USD') || 'MXN',
    tipoCambio: Number(row.tipo_cambio || 1),
    subtotal: Number(row.subtotal || 0),
    descuento: Number(row.descuento || 0),
    ivaTrasladado: Number(row.iva_trasladado || 0),
    isrRetenido: Number(row.isr_retenido || 0),
    ivaRetenido: Number(row.iva_retenido || 0),
    total: Number(row.total || 0),
    metodoPago: (row.metodo_pago as 'PUE' | 'PPD') || 'PUE',
    formaPago: String(row.forma_pago || '03'),
    usoCfdi: String(row.uso_cfdi || 'G03'),
    uuidRelacionado: row.uuid_relacionado ? String(row.uuid_relacionado) : null,
    statusSat: (row.status_sat as 'VIGENTE' | 'CANCELADO') || 'VIGENTE',
    ...(row.status_sat !== 'VIGENTE' && row.status_sat !== 'CANCELADO' ? { sinEstadoSat: true } : {}),
    validacionEfos: row.validacion_efos ? String(row.validacion_efos) : null,
    esCancelable: row.es_cancelable ? String(row.es_cancelable) : null,
    estatusCancelacion: row.estatus_cancelacion ? String(row.estatus_cancelacion) : null,
    polizaId: row.poliza_id ? String(row.poliza_id) : null,
    polizaFolio,
    deductiblePct:
      row.deductible_pct !== undefined && row.deductible_pct !== null
        ? Number(row.deductible_pct)
        : undefined,
    ...(art5IvaClassification ? { art5IvaClassification } : {}),
    ...(row.is_foreign_no_cfdi && row.deductible_pct === null ? { excludedFromFiscalCalculation: true } : {}),
    isForeignNoCfdi: Boolean(row.is_foreign_no_cfdi ?? false),
    taxBreakdown: readBreakdown(row.tax_breakdown),
    relatedDocs: readRelated(row.related_docs, row),
    ...(exp && ['01', '02', '03', '04'].includes(exp) ? { exportacion: exp as CfdiExportacion } : {}),
    informacionGlobal: readGlobal(row.informacion_global),
    cartaPorte: readWaybill(row.carta_porte),
    ...(row.tipo_cambio_invalido ? { tipoCambioInvalido: true } : {}),
    xmlRaw: row.xml_raw ? String(row.xml_raw) : '',
    createdAt: row.created_at ? String(row.created_at) : undefined
  } as CfdiDocument;
}
