import type { Database } from 'bun:sqlite';
import { buildCfdi40Xml, type Cfdi40BuilderInput } from '../../shared/cfdi-xml-builder';

type SeedCfdi = Cfdi40BuilderInput & {
  id: string;
  direction: 'EMITIDO' | 'RECIBIDO';
  polizaId: string | null;
};

const defaultInvoice = {
  moneda: 'MXN',
  tipoCambio: 1,
  descuento: 0,
  ivaRetenido: 0,
  isrRetenido: 0,
  usoCfdi: 'G03',
  uuidRelacionado: null,
  tipoComprobante: 'I' as const
};

export const INITIAL_CFDIS_SEED = [
  {
    ...defaultInvoice,
    id: 'cfdi_01',
    uuid: '8A4F92E1-10B4-4C7A-9E12-718293A4B5C1',
    fecha: '2026-10-03',
    direction: 'EMITIDO',
    serie: 'FAC',
    folio: '1041',
    emisorRfc: 'TNN2105148K2',
    emisorNombre: 'Tecnologías Nube del Norte S.A. de C.V.',
    receptorRfc: 'CAM1402109A1',
    receptorNombre: 'Corporativo Alfa de Monterrey S.A. de C.V.',
    conceptoPrincipal: 'Licenciamiento Anual Sistema Contable LibrePaq Pro',
    claveProdServ: '81112501',
    subtotal: 320000,
    ivaTrasladado: 51200,
    total: 371200,
    metodoPago: 'PUE',
    formaPago: '03',
    polizaId: 'pol_01'
  },
  {
    ...defaultInvoice,
    id: 'cfdi_02',
    uuid: '3C91D8A4-55E2-4F19-8B20-901234F5E6D2',
    fecha: '2026-10-07',
    direction: 'RECIBIDO',
    serie: 'AWS',
    folio: '99201',
    emisorRfc: 'AWS1509017M3',
    emisorNombre: 'Amazon Web Services México S. de R.L.',
    receptorRfc: 'TNN2105148K2',
    receptorNombre: 'Tecnologías Nube del Norte S.A. de C.V.',
    conceptoPrincipal:
      'Servicios de Cómputo en la Nube EC2, RDS PostgreSQL y S3 - Octubre 2026',
    claveProdServ: '81112105',
    subtotal: 68000,
    ivaTrasladado: 10880,
    total: 78880,
    metodoPago: 'PUE',
    formaPago: '03',
    polizaId: 'pol_02'
  },
  {
    ...defaultInvoice,
    id: 'cfdi_03',
    uuid: '7E12B4C8-88A1-4D22-B104-445566A7B8C3',
    fecha: '2026-10-10',
    direction: 'RECIBIDO',
    serie: 'ARR',
    folio: '508',
    emisorRfc: 'IRC091124P18',
    emisorNombre: 'Inmobiliaria Reforma Centro S.A. de C.V.',
    receptorRfc: 'TNN2105148K2',
    receptorNombre: 'Tecnologías Nube del Norte S.A. de C.V.',
    conceptoPrincipal: 'Renta mensual de oficinas corporativas Piso 14 - Octubre 2026',
    claveProdServ: '80131502',
    subtotal: 45000,
    ivaTrasladado: 7200,
    total: 52200,
    metodoPago: 'PUE',
    formaPago: '03',
    polizaId: 'pol_03'
  },
  {
    ...defaultInvoice,
    id: 'cfdi_04',
    uuid: 'F401A9B2-33C4-4E81-9A11-112233D4E5F4',
    fecha: '2026-10-15',
    direction: 'EMITIDO',
    serie: 'FAC',
    folio: '1042',
    emisorRfc: 'TNN2105148K2',
    emisorNombre: 'Tecnologías Nube del Norte S.A. de C.V.',
    receptorRfc: 'GLP1703198H4',
    receptorNombre: 'Grupo Logístico Pacífico S.A. de C.V.',
    conceptoPrincipal: 'Implementación de Módulo de Facturación Electrónica y Capacitación',
    claveProdServ: '81111812',
    subtotal: 185000,
    ivaTrasladado: 29600,
    total: 214600,
    metodoPago: 'PPD',
    formaPago: '99',
    polizaId: null
  },
  {
    ...defaultInvoice,
    id: 'cfdi_05',
    uuid: 'D920E1C7-77B2-4A90-8C15-667788E9F0A5',
    fecha: '2026-10-18',
    direction: 'RECIBIDO',
    serie: 'HON',
    folio: '219',
    emisorRfc: 'DCM1206084T9',
    emisorNombre: 'Despacho Contable y Fiscal Mexicano S.C.',
    receptorRfc: 'TNN2105148K2',
    receptorNombre: 'Tecnologías Nube del Norte S.A. de C.V.',
    conceptoPrincipal: 'Servicios de Auditoría Fiscal y Dictamen Financiero Octubre 2026',
    claveProdServ: '84111600',
    subtotal: 28000,
    ivaTrasladado: 4480,
    total: 32480,
    metodoPago: 'PUE',
    formaPago: '03',
    polizaId: null
  },
  {
    ...defaultInvoice,
    id: 'cfdi_06',
    uuid: 'A190C8B4-12D3-4F45-9B78-998877C6D5E6',
    fecha: '2026-10-19',
    direction: 'RECIBIDO',
    serie: 'TEL',
    folio: '88412',
    emisorRfc: 'TME840815KT6',
    emisorNombre: 'Teléfonos de México S.A.B. de C.V.',
    receptorRfc: 'TNN2105148K2',
    receptorNombre: 'Tecnologías Nube del Norte S.A. de C.V.',
    conceptoPrincipal: 'Enlace Dedicado Fibra Óptica Empresarial 1 Gbps Simétrico',
    claveProdServ: '83111603',
    subtotal: 12500,
    ivaTrasladado: 2000,
    total: 14500,
    metodoPago: 'PUE',
    formaPago: '03',
    polizaId: null
  }
] satisfies SeedCfdi[];

export function seedCfdisOnDb(
  db: Database,
  companyId: string,
  documents: readonly SeedCfdi[],
  mode: 'initial' | 'upgrade'
): void {
  const insertCfdi = db.prepare(`
    ${mode === 'upgrade' ? 'INSERT OR IGNORE' : 'INSERT'} INTO cfdi_documents (
      id, company_id, uuid, fecha, tipo_comprobante, direction, serie, folio,
      emisor_rfc, emisor_nombre, receptor_rfc, receptor_nombre,
      concepto_principal, clave_prod_serv, moneda, tipo_cambio,
      subtotal, descuento, iva_trasladado, isr_retenido, iva_retenido, total,
      metodo_pago, forma_pago, uso_cfdi, uuid_relacionado, status_sat, poliza_id, xml_raw
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'VIGENTE', ?, ?)
  `);
  for (const c of documents) {
    insertCfdi.run(
      c.id, companyId, c.uuid, c.fecha, c.tipoComprobante, c.direction, c.serie, c.folio,
      c.emisorRfc, c.emisorNombre, c.receptorRfc, c.receptorNombre,
      c.conceptoPrincipal, c.claveProdServ, c.moneda, c.tipoCambio,
      c.subtotal, c.descuento, c.ivaTrasladado, c.isrRetenido, c.ivaRetenido, c.total,
      c.metodoPago, c.formaPago, c.usoCfdi, c.uuidRelacionado ?? null, c.polizaId, buildCfdi40Xml(c)
    );
  }
}
