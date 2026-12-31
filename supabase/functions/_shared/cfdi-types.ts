export interface Traslados {
  base16: number;
  iva16: number;
  base8: number;
  iva8: number;
  base0: number;
  baseExento: number;
  ieps: number;
}

export interface CfdiTaxBreakdown extends Traslados {
  baseNoObjeto?: number;
  objetoImp?: string;
  localRetenido?: number;
  localTrasladado?: number;
  /** REP sin impuestos explícitos: base0 fabricada = monto pagado; la DIOT hereda la tasa del PPD original. */
  isSyntheticFallback?: boolean;
}

export interface RelatedPayment {
  idDocumento: string;
  numParcialidad: number;
  impSaldoAnt: number;
  impPagado: number;
  impSaldoInsoluto: number;
  monedaDr?: string;
  equivalenciaDr?: number;
  equivalenciaDrInvalida?: boolean;
  saldoInsolutoInconsistente?: boolean;
  pagoMoneda?: string;
  pagoTipoCambio?: number;
}

export interface CfdiBase {
  uuid: string;
  fecha: string;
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
  subtotal: number;
  descuento: number;
  ivaTrasladado: number;
  isrRetenido: number;
  ivaRetenido: number;
  total: number;
  formaPago: string;
  usoCfdi: string;
}

export interface CfdiFields extends CfdiBase {
  fechaPago?: string | null;
  tipoCambioInvalido?: boolean;
  uuidsRelacionados?: string[];
  otrosPagosNomina?: number;
}

export interface ExplicitTaxAccum extends Traslados {
  hasExplicit: boolean;
  isrRet: number;
  ivaRet: number;
}

export interface XmlReader<Node> {
  getAttr(node: Node | null, key: string): string;
  numAttr(node: Node | null, key: string): number;
  findNodes(node: Node, tag: string): Node[];
  findNode(node: Node, tag: string): Node | null;
  round2(value: number): number;
}
