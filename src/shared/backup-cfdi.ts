import { z } from 'zod';

const cfdiTaxBreakdown = z.looseObject({
  base16: z.number(), iva16: z.number(), base8: z.number(), iva8: z.number(), base0: z.number(),
  baseExento: z.number(), baseNoObjeto: z.number().optional(), ieps: z.number(),
  objetoImp: z.string().optional(), isSyntheticFallback: z.boolean().optional(),
});

const cfdiRelatedDoc = z.looseObject({
  idDocumento: z.string(), numParcialidad: z.number(), impSaldoAnt: z.number(), impPagado: z.number(),
  impSaldoInsoluto: z.number(), fechaPago: z.string().nullable().optional(),
  monedaDr: z.string().optional(), equivalenciaDr: z.number().optional(),
  equivalenciaDrInvalida: z.boolean().optional(), saldoInsolutoInconsistente: z.boolean().optional(),
  pagoMoneda: z.string().optional(), pagoTipoCambio: z.number().optional(),
});

const cfdiInformacionGlobal = z.looseObject({
  periodicidad: z.string(), meses: z.string(), anio: z.string(),
});

const cfdiCartaPorte = z.looseObject({
  version: z.string(), idCcp: z.string(), idCcpValid: z.boolean(), transpInternac: z.string(),
  totalDistRec: z.number().optional(), hasUbicacionesOrigenDestino: z.boolean().optional(),
  hasMercancias: z.boolean().optional(), isComplete: z.boolean().optional(),
});

export const cfdiDocument = z.looseObject({
  fiscalColumns: z.object({
    base_iva_0: z.number(), base_iva_8: z.number(), base_iva_16: z.number(), base_iva_exento: z.number(),
    iva_8: z.number(), iva_16: z.number(), ieps_retenido: z.number(), ieps_trasladado: z.number(),
    last_sat_check_at: z.string().nullable(), sat_es_cancelable: z.string().nullable(),
    sat_estatus_cancelacion: z.string().nullable(), sat_validacion_efos: z.string().nullable(),
    tax_breakdown_json: z.json(),
  }).optional(),
  id: z.string().min(1), companyId: z.string().min(1), uuid: z.string(), fecha: z.string(),
  fechaPago: z.string().nullable().optional(), tipoComprobante: z.enum(['I', 'E', 'P', 'N', 'T']),
  direction: z.enum(['EMITIDO', 'RECIBIDO']), serie: z.string(), folio: z.string(),
  emisorRfc: z.string(), emisorNombre: z.string(), receptorRfc: z.string(), receptorNombre: z.string(),
  conceptoPrincipal: z.string(), claveProdServ: z.string(), moneda: z.string(), tipoCambio: z.number(),
  tipoCambioInvalido: z.boolean().optional(), subtotal: z.number(), descuento: z.number(),
  ivaTrasladado: z.number(), isrRetenido: z.number(), ivaRetenido: z.number(), total: z.number(),
  metodoPago: z.enum(['PUE', 'PPD']), formaPago: z.string(), usoCfdi: z.string(),
  uuidRelacionado: z.string().nullable().optional(), statusSat: z.enum(['VIGENTE', 'CANCELADO']),
  validacionEfos: z.string().nullable().optional(), esCancelable: z.string().nullable().optional(),
  estatusCancelacion: z.string().nullable().optional(), polizaId: z.string().nullable(),
  polizaFolio: z.string().nullable().optional(), deductiblePct: z.number().optional(),
  art5IvaClassification: z.enum(['GRAVADO', 'EXENTO', 'MIXTO']).optional(),
  isForeignNoCfdi: z.boolean().optional(), libreCargaReversed: z.boolean().optional(),
  xmlRaw: z.string(), taxBreakdown: cfdiTaxBreakdown.nullable().optional(),
  relatedDocs: z.array(cfdiRelatedDoc).nullable().optional(),
  exportacion: z.enum(['01', '02', '03', '04']).optional(),
  informacionGlobal: cfdiInformacionGlobal.nullable().optional(),
  cartaPorte: cfdiCartaPorte.nullable().optional(), createdAt: z.string().optional(),
});
