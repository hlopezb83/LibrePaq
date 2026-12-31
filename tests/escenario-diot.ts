import { computeDiotReportData } from '../src/shared/engine/diot.engine';
import type { CfdiDocument, Company } from '../src/shared/types';
import { makeSeedTrialBalance } from './cuentas-prueba';

export function escenarioDiot(company: Company) {
  function cfdi(o: Partial<CfdiDocument> = {}): CfdiDocument {
    return {
      id: 'c1', companyId: company.id, uuid: 'AAAA1111-1111-4111-8111-111111111111', fecha: '2026-06-15',
      tipoComprobante: 'I', direction: 'RECIBIDO', serie: 'A', folio: '1', emisorRfc: 'PRO010101AA1',
      emisorNombre: 'Proveedor SA', receptorRfc: company.rfc, receptorNombre: company.name,
      conceptoPrincipal: 'Servicios', claveProdServ: '81112100', moneda: 'MXN', tipoCambio: 1, subtotal: 1000,
      descuento: 0, ivaTrasladado: 160, isrRetenido: 0, ivaRetenido: 0, total: 1160, metodoPago: 'PUE',
      formaPago: '03', usoCfdi: 'G03', statusSat: 'VIGENTE', polizaId: 'p1', xmlRaw: '', ...o
    };
  }

  const run = (cfdis: CfdiDocument[], extra: Partial<Parameters<typeof computeDiotReportData>[0]> = {}) =>
    computeDiotReportData({
      company, ejercicio: 2026, periodo: 6, cfdis, polizaIdsInPeriod: new Set(['p1', 'p2', 'p3']), trialBalance: makeSeedTrialBalance(company.id), ...extra
    });

  return { cfdi, run };
}
