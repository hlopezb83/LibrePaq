import { expect, test } from 'bun:test';
import { initDatabase } from '../schema';
import { db } from '../connection';
import { setPeriodLock } from '../repositories/period-locks.repo';
import { createCompanyRecord, deleteCompanyRecord } from '../repositories/companies.repo';
import { deleteCfdiRecord, getCfdiById, insertParsedCfdiRecord } from '../repositories/cfdi.repo';

test('El candado de enero mantiene en la Bóveda un pago histórico timbrado en febrero', () => {
  initDatabase();
  const companyRef = createCompanyRecord({
    name: 'Prueba del periodo de pagos', rfc: 'CFD2001019K2', regimenFiscal: '601',
    codigoPostal: '64000', currentYear: 2026, currentPeriod: 2
  });
  try {
    const historical = {
      uuid: 'A1111111-2222-3333-4444-555555555555', serie: 'P', folio: '1', fecha: '2026-02-08',
      tipoComprobante: 'P', emisorRfc: 'PRO120304AA1', emisorNombre: 'Proveedor',
      receptorRfc: companyRef.rfc, receptorNombre: companyRef.name, conceptoPrincipal: 'Pago',
      claveProdServ: '84111506', moneda: 'MXN', tipoCambio: 1, subtotal: 100, descuento: 0,
      ivaTrasladado: 0, isrRetenido: 0, ivaRetenido: 0, total: 100, metodoPago: 'PUE',
      formaPago: '03', usoCfdi: 'CP01', uuidRelacionado: null,
      xmlRaw: '<cfdi:Comprobante><pago20:Pago FechaPago="2026-01-31T12:00:00"/></cfdi:Comprobante>'
    } as const;
    const doc = insertParsedCfdiRecord(companyRef, historical);
    // Simular la fila histórica anterior al índice de fecha de pago.
    db.prepare('UPDATE cfdi_documents SET fecha_pago=NULL WHERE id=?').run(doc.id);
    setPeriodLock(companyRef.id, 2026, 1, true);
    try {
      expect(getCfdiById(doc.id)?.fechaPago).toBe('2026-01-31');
      expect(() => insertParsedCfdiRecord(companyRef, {
        ...historical, uuid: 'B1111111-2222-3333-4444-555555555555'
      })).toThrow(/cerrado/i);
      expect(() => deleteCfdiRecord(doc.id)).toThrow(/cerrado/i);
      expect(getCfdiById(doc.id)).not.toBeNull();
    } finally {
      setPeriodLock(companyRef.id, 2026, 1, false);
      deleteCfdiRecord(doc.id);
    }
  } finally {
    deleteCompanyRecord(companyRef.id);
  }
});
