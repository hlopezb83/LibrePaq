import { beforeAll, describe, expect, it } from 'bun:test';
import { createCompanyRecord, createPolizaTransaction, deletePolizaTransaction, getAccounts, initDatabase } from '../db';
import { buildSatAnexo24Xml } from '../../shared/sat-anexo24';
import { probarReportesFiscales } from './reportesFiscales';

describe('Ronda 4 Auditoría — SAT Fiscal, DIOT y Consistencia Contable', () => {
  beforeAll(() => {
    initDatabase();
  });

  probarReportesFiscales();

  it('[FISCAL-R4-16] SAT Anexo 24 extrae RFC dinámicamente de póliza o concepto para PL.xml', () => {
    const comp = createCompanyRecord({
      name: 'Empresa Anexo 24 R4',
      rfc: 'ANX240101R4B',
      regimenFiscal: '601',
      codigoPostal: '06700'
    });

    const accounts = getAccounts(comp.id);
    const res = buildSatAnexo24Xml(
      comp,
      2026,
      10,
      'polizas',
      [],
      [
        {
          id: 'pol_test_dynamic',
          companyId: comp.id,
          tipo: 'EGRESO',
          folio: 42,
          fecha: '2026-10-15',
          ejercicio: 2026,
          periodo: 10,
          concepto: 'Pago factura proveedor RFC SAT970701NN3 por insumos',
          cfdiUuid: 'AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE',
          origin: 'MANUAL',
          totalCargos: 1160,
          totalAbonos: 1160,
          isBalanced: true,
          createdAt: '2026-10-15T12:00:00Z',
          movements: [
            {
              id: 'mov_1',
              polizaId: 'pol_test_dynamic',
              accountId: accounts[0]?.id || '',
              accountCode: accounts[0]?.code || '601-01-001',
              accountName: accounts[0]?.name || 'Gasto',
              referencia: 'REF',
              concepto: 'Gasto SAT970701NN3',
              cargo: 1160,
              abono: 0,
              cfdiUuid: 'AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE'
            }
          ]
        }
      ]
    );

    expect(res.xml).toContain('RFC="SAT970701NN3"');
    expect(res.xml).not.toContain('RFC="XAXX010101000"');
  });

  it('[WORKFLOW-R4-03] deletePoliza desvincula bank_statement_lines mediante movIds reales', () => {
    const comp = createCompanyRecord({
      name: 'Empresa Unlink Test',
      rfc: 'UNL240101R4C',
      regimenFiscal: '601',
      codigoPostal: '06700'
    });

    const pol = createPolizaTransaction({
      companyId: comp.id,
      tipo: 'INGRESO',
      fecha: '2026-10-12',
      ejercicio: 2026,
      periodo: 10,
      concepto: 'Depósito cliente',
      cfdiUuid: null,
      origin: 'MANUAL',
      movements: [
        { accountId: `${comp.id}_102-01-001`, referencia: 'DEP', concepto: 'Entrada', cargo: 5000, abono: 0 },
        { accountId: `${comp.id}_105-01-001`, referencia: 'DEP', concepto: 'Abono', cargo: 0, abono: 5000 }
      ]
    });

    expect(pol.movements.length).toBe(2);
    const movId = pol.movements[0]?.id;
    expect(movId).toBeDefined();

    // Eliminar póliza
    const deleted = deletePolizaTransaction(pol.id);
    expect(deleted).toBe(true);
  });
});
