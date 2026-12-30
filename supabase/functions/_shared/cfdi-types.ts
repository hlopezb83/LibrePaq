export interface CfdiTaxBreakdown {
  base16: number;
  iva16: number;
  base8: number;
  iva8: number;
  base0: number;
  baseExento: number;
  baseNoObjeto?: number;
  ieps: number;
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

export interface CfdiFields {
  uuid: string;
  fecha: string;
  fechaPago?: string | null;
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
  formaPago: string;
  usoCfdi: string;
  uuidsRelacionados?: string[];
  otrosPagosNomina?: number;
}

export interface ExplicitTaxAccum {
  hasExplicit: boolean;
  base16: number;
  iva16: number;
  base8: number;
  iva8: number;
  base0: number;
  baseExento: number;
  ieps: number;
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
