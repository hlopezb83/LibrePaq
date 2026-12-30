import type { CfdiTaxBreakdown, ExplicitTaxAccum, RelatedPayment } from '../../../supabase/functions/_shared/cfdi-types';

export type CfdiTipo = 'I' | 'E' | 'P' | 'N' | 'T';

export type CfdiExportacion = '01' | '02' | '03' | '04';

export interface CfdiInformacionGlobal {
  periodicidad: string;
  meses: string;
  anio: string;
}

export interface CfdiCartaPorte {
  version: string;
  idCcp: string;
  idCcpValid: boolean;
  transpInternac: string;
  totalDistRec?: number;
  hasUbicacionesOrigenDestino?: boolean;
  hasMercancias?: boolean;
  isComplete?: boolean;
}

export type { CfdiTaxBreakdown };

export interface CfdiRelatedDoc extends RelatedPayment {
  fechaPago?: string | null;
  /** Impuestos de un nodo Pago, en moneda del encabezado. Solo en su primer DR. */
  impuestosPago?: ExplicitTaxAccum;
}

export interface CfdiRelatedDocMeta {
  tipoCambio?: number;
  moneda?: string;
  conceptoPrincipal?: string;
  claveProdServ?: string;
  regimenEmisor?: string;
  emisorNombre?: string;
  usoCfdi?: string;
  subtotalMxn?: number;
  ivaTrasladadoMxn?: number;
  totalMxn?: number;
  isrRetenidoMxn?: number;
  ivaRetenidoMxn?: number;
  deductiblePct?: number;
}

export interface CfdiDocument {
  /** Exclusivo del respaldo. El motor sigue consultando taxBreakdown. */
  fiscalColumns?: Record<string, unknown>;
  id: string;
  companyId: string;
  uuid: string;
  fecha: string;
  fechaPago?: string | null;
  tipoComprobante: CfdiTipo;
  direction: 'EMITIDO' | 'RECIBIDO';
  serie: string;
  folio: string;
  emisorRfc: string;
  emisorNombre: string;
  receptorRfc: string;
  receptorNombre: string;
  conceptoPrincipal: string;
  claveProdServ: string;
  moneda: string;
  tipoCambio: number;
  tipoCambioInvalido?: boolean;
  subtotal: number;
  descuento: number;
  ivaTrasladado: number;
  isrRetenido: number;
  ivaRetenido: number;
  total: number;
  metodoPago: 'PUE' | 'PPD';
  formaPago: string;
  usoCfdi: string;
  uuidRelacionado?: string | null;
  statusSat: 'VIGENTE' | 'CANCELADO';
  sinEstadoSat?: boolean;
  validacionEfos?: string | null;
  esCancelable?: string | null;
  estatusCancelacion?: string | null;
  /** Sustitución de REP acreditada por la Bóveda. No altera la vigencia ante el SAT. */
  repSustituto?: { uuid: string; folio: string; polizaId: string | null; polizaFolio?: string | null } | null;
  polizaId: string | null;
  polizaFolio?: string | null;
  deductiblePct?: number;
  art5IvaClassification?: 'GRAVADO' | 'EXENTO' | 'MIXTO';
  isForeignNoCfdi?: boolean;
  /** Pendiente o no aplicable. Se conserva íntegro para contabilidad. */
  excludedFromFiscalCalculation?: boolean;
  /** Reversión contable sin cambio en la situación fiscal del documento. */
  libreCargaReversed?: boolean;
  xmlRaw: string;
  taxBreakdown?: CfdiTaxBreakdown | null;
  relatedDocs?: CfdiRelatedDoc[] | null;
  exportacion?: CfdiExportacion;
  informacionGlobal?: CfdiInformacionGlobal | null;
  cartaPorte?: CfdiCartaPorte | null;
  createdAt?: string;
}
