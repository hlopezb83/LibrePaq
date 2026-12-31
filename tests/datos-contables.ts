export const facturaDeServicios = {
  tipoComprobante: 'I',
  direction: 'RECIBIDO',
  serie: 'A',
  folio: '1',
  emisorRfc: 'PROV010101AA1',
  emisorNombre: 'Proveedor SA',
  receptorRfc: 'EMP260101AA1',
  receptorNombre: 'Empresa SA',
  conceptoPrincipal: 'Servicios',
  claveProdServ: '81112100',
  moneda: 'MXN',
  tipoCambio: 1,
  subtotal: 1000,
  descuento: 0,
  ivaTrasladado: 160,
  isrRetenido: 0,
  ivaRetenido: 0,
  total: 1160,
  metodoPago: 'PUE',
  formaPago: '03',
  usoCfdi: 'G03'
} as const;

export const empresaDePrueba = {
  regimenFiscal: '601',
  codigoPostal: '06600',
  maskFormat: 'XXX-XX-XXX',
  currentYear: 2026,
  currentPeriod: 10,
  createdAt: '2026-01-01T00:00:00Z'
} as const;

export const saldosEnCero = {
  currency: 'MXN',
  initialBalance: 0,
  initialBalanceComputed: 0,
  periodCharges: 0,
  periodCredits: 0,
  finalBalance: 0
} as const;
