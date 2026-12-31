import { getCfdiAccountingDate as getCfdiEffectivePeriodDate, parseCalendarDate } from '../../shared/date-utils';
import type { GetCfdisOptions } from '../data-client-documentos.types';
import { pendingForJournal } from '../../shared/workspace-count';
import { fromCents, toCents } from '../../shared/engine/invariants-and-math';
import { mxnCents } from '../librecarga/moneda';
import type { CfdiDocument } from '../../shared/types';

export type CfdiTabFilter = 'ALL' | 'EMITIDO' | 'RECIBIDO' | 'PENDING';
export type CfdiTipoFilter = 'ALL' | 'I' | 'E' | 'P' | 'N' | 'T' | 'RET';
export type CfdiMetodoFilter = 'ALL' | 'PUE' | 'PPD';
export type CfdiStatusSatFilter = 'ALL' | 'VIGENTE' | 'CANCELADO' | 'CANCELADO_CON_POLIZA' | 'TC_INVALIDO';
export type CfdiFormaPagoFilter =
  | 'ALL' | '01' | '02' | '03' | '04' | '05' | '06' | '08'
  | '12' | '13' | '14' | '15' | '17' | '23' | '24' | '25'
  | '26' | '27' | '28' | '29' | '30' | '31' | '99';

export const CFDI_TIPO_FILTERS: ReadonlyArray<{ id: CfdiTipoFilter; label: string }> = [
  { id: 'ALL', label: 'Todos los Tipos' },
  { id: 'I', label: 'Tipo I (Ingreso/Gasto)' },
  { id: 'E', label: 'Tipo E (Nota Créd.)' },
  { id: 'P', label: 'Tipo P (REP 2.0)' },
  { id: 'N', label: 'Tipo N (Nómina)' },
  { id: 'T', label: 'Tipo T (Traslado)' },
  { id: 'RET', label: 'Con Retenciones' }
];

export const CFDI_STATUS_SAT_FILTERS: ReadonlyArray<{ id: CfdiStatusSatFilter; label: string }> = [
  { id: 'ALL', label: 'Todos' },
  { id: 'VIGENTE', label: 'Vigente' },
  { id: 'CANCELADO', label: 'Cancelado' },
  { id: 'CANCELADO_CON_POLIZA', label: 'Cancelado c/Póliza' },
  { id: 'TC_INVALIDO', label: 'TC moneda extranjera inválido' }
];

export const CFDI_FORMA_PAGO_FILTERS: ReadonlyArray<{ id: CfdiFormaPagoFilter; label: string }> = [
  { id: 'ALL', label: 'Todas' },
  { id: '01', label: '01 Efectivo' },
  { id: '02', label: '02 Cheque' },
  { id: '03', label: '03 Transf.' },
  { id: '04', label: '04 Tarjeta créd.' },
  { id: '05', label: '05 Monedero elec.' },
  { id: '06', label: '06 Dinero elec.' },
  { id: '08', label: '08 Vales desp.' },
  { id: '12', label: '12 Dación pago' },
  { id: '13', label: '13 Subrogación' },
  { id: '14', label: '14 Consignación' },
  { id: '15', label: '15 Condonación' },
  { id: '17', label: '17 Compensación' },
  { id: '23', label: '23 Novación' },
  { id: '24', label: '24 Confusión' },
  { id: '25', label: '25 Remisión deuda' },
  { id: '26', label: '26 Prescripción' },
  { id: '27', label: '27 Satisf. acreedor' },
  { id: '28', label: '28 Tarjeta déb.' },
  { id: '29', label: '29 Tarjeta serv.' },
  { id: '30', label: '30 Aplic. antic.' },
  { id: '31', label: '31 Interm. pagos' },
  { id: '99', label: '99 Por def.' }
];

export { getCfdiEffectivePeriodDate };

export function filterCfdisByPeriod(list: CfdiDocument[], opts?: GetCfdisOptions) {
  if (!opts?.ejercicio && !opts?.periodo) return list;
  return list.filter(doc => {
    const { year, month } = parseCalendarDate(getCfdiEffectivePeriodDate(doc));
    return (!opts.ejercicio || opts.ejercicio === year) && (!opts.periodo || opts.periodo === month);
  });
}

export type VaultDocument = Pick<CfdiDocument, 'id' | 'uuid' | 'fecha' | 'fechaPago' | 'tipoComprobante' |
  'direction' | 'serie' | 'folio' | 'emisorRfc' | 'emisorNombre' | 'receptorRfc' | 'receptorNombre' |
  'conceptoPrincipal' | 'moneda' | 'tipoCambio' | 'subtotal' | 'descuento' | 'ivaTrasladado' |
  'isrRetenido' | 'ivaRetenido' | 'total' | 'metodoPago' | 'formaPago' | 'statusSat' | 'polizaId' |
  'tipoCambioInvalido' | 'isForeignNoCfdi' | 'libreCargaReversed' | 'repSustituto'>;

export const isCfdiPendingForPoliza: (doc: VaultDocument) => boolean = pendingForJournal;

export function filterCfdis<T extends VaultDocument>(
  cfdis: T[],
  tab: CfdiTabFilter,
  tipoFilter: CfdiTipoFilter,
  searchQuery: string,
  periodScope: 'CURRENT' | 'ALL',
  currentPeriodPrefix: string,
  metodoFilter: CfdiMetodoFilter = 'ALL',
  statusSatFilter: CfdiStatusSatFilter = 'ALL',
  formaPagoFilter: CfdiFormaPagoFilter = 'ALL'
): T[] {
  const yearPrefix = currentPeriodPrefix.slice(0, 4);
  const q = searchQuery.trim().toLowerCase();
  const repFolio = /^p-?\d+$/.test(q) ? q.replace('-', '') : null;

  return cfdis.filter((doc) => {
    const effectiveDate = getCfdiEffectivePeriodDate(doc);
    if (periodScope === 'CURRENT') {
      if (!effectiveDate.startsWith(currentPeriodPrefix)) return false;
    } else if (yearPrefix && !effectiveDate.startsWith(yearPrefix)) {
      return false;
    }

    if (tab === 'EMITIDO' && doc.direction !== 'EMITIDO') return false;
    if (tab === 'RECIBIDO' && doc.direction !== 'RECIBIDO') return false;
    if (tab === 'PENDING' && !isCfdiPendingForPoliza(doc)) return false;

    if (tipoFilter === 'I' && doc.tipoComprobante !== 'I') return false;
    if (tipoFilter === 'E' && doc.tipoComprobante !== 'E') return false;
    if (tipoFilter === 'P' && doc.tipoComprobante !== 'P') return false;
    if (tipoFilter === 'N' && doc.tipoComprobante !== 'N') return false;
    if (tipoFilter === 'T' && doc.tipoComprobante !== 'T') return false;
    if (tipoFilter === 'RET' && doc.isrRetenido + doc.ivaRetenido <= 0) return false;

    if (metodoFilter === 'PUE' && doc.metodoPago !== 'PUE') return false;
    if (metodoFilter === 'PPD' && doc.metodoPago !== 'PPD') return false;

    if (statusSatFilter === 'VIGENTE' && (doc.statusSat === 'CANCELADO' || doc.libreCargaReversed)) return false;
    if (statusSatFilter === 'CANCELADO' && doc.statusSat !== 'CANCELADO') return false;
    if (
      statusSatFilter === 'CANCELADO_CON_POLIZA' &&
      !(doc.statusSat === 'CANCELADO' && Boolean(doc.polizaId))
    ) {
      return false;
    }
    if (statusSatFilter === 'TC_INVALIDO' && doc.tipoCambioInvalido !== true) return false;

    if (formaPagoFilter !== 'ALL' && (doc.formaPago || '') !== formaPagoFilter) return false;

    if (!q) return true;
    return (
      (repFolio !== null && doc.tipoComprobante === 'P' &&
        ((doc.serie ?? '').trim() + (doc.folio ?? '').trim()).replaceAll('-', '').toLowerCase() === repFolio) ||
      doc.uuid.toLowerCase().includes(q) ||
      doc.emisorNombre.toLowerCase().includes(q) ||
      doc.emisorRfc.toLowerCase().includes(q) ||
      doc.receptorNombre.toLowerCase().includes(q) ||
      doc.receptorRfc.toLowerCase().includes(q) ||
      doc.conceptoPrincipal.toLowerCase().includes(q) ||
      `${doc.serie}-${doc.folio}`.toLowerCase().includes(q)
    );
  });
}

/** Calcula totales visibles excluyendo CANCELADO, Traslados (T), Pagos (P) y TC inválido, convirtiendo FX a MXN y restando Notas de Crédito (E). */
export function computeCfdiTotals(filteredCfdis: Iterable<VaultDocument>) {
  let subtotalCents = 0;
  let ivaCents = 0;
  let retencionesCents = 0;
  let totalCents = 0;

  for (const d of filteredCfdis) {
    const cur = (d.moneda || 'MXN').toUpperCase();
    if (
      d.libreCargaReversed ||
      d.statusSat === 'CANCELADO' ||
      d.tipoComprobante === 'T' ||
      d.tipoComprobante === 'P' ||
      d.tipoCambioInvalido === true ||
      (cur !== 'MXN' && cur !== 'XXX' && !(d.tipoCambio && d.tipoCambio > 0))
    ) {
      continue;
    }
    const sign = d.tipoComprobante === 'E' ? -1 : 1;
    const tc = cur !== 'MXN' && d.tipoCambio && d.tipoCambio > 0 ? d.tipoCambio : 1;
    const imported = d.isForeignNoCfdi && d.uuid?.startsWith('EXT-LC-');
    subtotalCents += sign * (imported ? mxnCents(d.subtotal, tc) : toCents(d.subtotal * tc));
    ivaCents += sign * toCents(d.ivaTrasladado * tc);
    retencionesCents += sign * toCents((d.isrRetenido + d.ivaRetenido) * tc);
    totalCents += sign * (imported ? mxnCents(d.total, tc) : toCents(d.total * tc));
  }

  return {
    subtotal: fromCents(subtotalCents),
    iva: fromCents(ivaCents),
    retenciones: fromCents(retencionesCents),
    total: fromCents(totalCents)
  };
}
