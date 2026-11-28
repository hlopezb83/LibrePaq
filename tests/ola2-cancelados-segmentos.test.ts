import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { QueryClient } from '@tanstack/react-query';
import { buildAutoPolizaPlan } from '../src/shared/engine/auto-poliza.engine';
import type { Account, CfdiDocument, Poliza } from '../src/shared/types';
import { apiClient } from '../src/lib/api-client';
import { reverseCancelledCfdiPolizas } from '../src/views/cfdi/reverseCancelledCfdiPoliza';

function makeAccount(code: string, name: string, type: Account['type']): Account {
  return {
    id: `acc-${code}`,
    companyId: 'comp-1',
    code,
    name,
    type,
    nature: type === 'ACTIVO' || type === 'GASTOS' || type === 'COSTOS' ? 'DEUDORA' : 'ACREEDORA',
    level: 3,
    isAffectable: true,
    parentCode: null,
    satGroupCode: '100.01',
    currency: 'MXN',
    initialBalance: 0
  };
}

const BASE_ACCOUNTS: Account[] = [
  makeAccount('102-01-001', 'Bancos Nacionales', 'ACTIVO'),
  makeAccount('105-01-001', 'Clientes Nacionales', 'ACTIVO'),
  makeAccount('118-01-001', 'IVA Acreditable Pagado', 'ACTIVO'),
  makeAccount('208-01-001', 'IVA Trasladado Cobrado', 'PASIVO'),
  makeAccount('401-01-001', 'Ingresos Gravados 16%', 'INGRESOS'),
  makeAccount('601-01-001', 'Gastos Generales', 'GASTOS')
];

function makeCfdi(overrides: Partial<CfdiDocument> = {}): CfdiDocument {
  return {
    id: 'cfdi-1',
    companyId: 'comp-1',
    uuid: '11111111-1111-1111-1111-111111111111',
    fecha: '2025-12-20',
    tipoComprobante: 'I',
    direction: 'EMITIDO',
    serie: 'A',
    folio: '100',
    emisorRfc: 'AAA010101AAA',
    emisorNombre: 'Emisor SA',
    receptorRfc: 'BBB010101BBB',
    receptorNombre: 'Receptor SA',
    conceptoPrincipal: 'Servicios profesionales',
    claveProdServ: '80101500',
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
    usoCfdi: 'G03',
    statusSat: 'VIGENTE',
    polizaId: null,
    xmlRaw: '',
    ...overrides
  };
}

describe('P1 Cancelados: reverseCancelledCfdiPolizas multi-ejercicio y desvinculación', () => {
  test('busca pólizas en todos los ejercicios (dic->ene) y limpia polizaId en CFDI y caché', async () => {
    const origGetPolizas = apiClient.getPolizas;
    const origCreatePoliza = apiClient.createPoliza;
    const getPolizasCalls: Array<{ companyId: string; year?: number; period?: number | 'ALL' }> = [];
    const unlinked: Array<{ companyId: string; cfdiIds: string[] }> = [];

    const decPoliza: Poliza = {
      id: 'pol-dec-2025',
      companyId: 'comp-1',
      tipo: 'INGRESO',
      folio: 42,
      fecha: '2025-12-28',
      ejercicio: 2025,
      periodo: 12,
      concepto: 'Ingreso dic 2025',
      cfdiUuid: '11111111-1111-1111-1111-111111111111',
      origin: 'ADD_AUTO',
      isBalanced: true,
      createdAt: '2025-12-28T00:00:00Z',
      totalCargos: 1160,
      totalAbonos: 1160,
      movements: [
        {
          id: 'm1',
          polizaId: 'pol-dec-2025',
          accountId: 'acc-102-01-001',
          accountCode: '102-01-001',
          accountName: 'Bancos',
          referencia: 'A-100',
          concepto: 'Cobro',
          cargo: 1160,
          abono: 0,
          cfdiUuid: '11111111-1111-1111-1111-111111111111'
        },
        {
          id: 'm2',
          polizaId: 'pol-dec-2025',
          accountId: 'acc-401-01-001',
          accountCode: '401-01-001',
          accountName: 'Ingresos',
          referencia: 'A-100',
          concepto: 'Venta',
          cargo: 0,
          abono: 1160,
          cfdiUuid: '11111111-1111-1111-1111-111111111111'
        }
      ]
    };

    const queryClient = new QueryClient();
    queryClient.setQueryData<CfdiDocument[]>(['cfdis', 'comp-1'], [
      makeCfdi({ id: 'cfdi-1', statusSat: 'CANCELADO', polizaId: 'pol-dec-2025', polizaFolio: 'INGRESO-42' })
    ]);

    (apiClient as unknown as Record<string, unknown>).getPolizas = async (
      companyId: string,
      year?: number,
      period?: number | 'ALL'
    ) => {
      getPolizasCalls.push({ companyId, year, period });
      return year === undefined ? [decPoliza] : [];
    };
    (apiClient as unknown as Record<string, unknown>).createPoliza = async (draft: Record<string, unknown>) => ({
      ...draft,
      id: 'pol-rev-2026',
      companyId: 'comp-1',
      folio: 1,
      ejercicio: 2026,
      periodo: 1,
      totalCargos: 1160,
      totalAbonos: 1160
    });

    try {
      const count = await reverseCancelledCfdiPolizas({
        companyId: 'comp-1',
        currentYear: 2026,
        currentPeriod: 1,
        isPeriodLocked: false,
        isReadOnlyClient: false,
        targetCfdis: [{ id: 'cfdi-1', uuid: '11111111-1111-1111-1111-111111111111', polizaId: 'pol-dec-2025' }],
        queryClient,
        unlinkCfdiPolizas: async (companyId, cfdiIds) => {
          unlinked.push({ companyId, cfdiIds });
        },
        toast: { success: () => {}, info: () => {}, error: () => {} }
      });

      expect(count).toBe(1);
      expect(getPolizasCalls).toEqual([{ companyId: 'comp-1', year: undefined, period: 'ALL' }]);
      expect(unlinked).toEqual([{ companyId: 'comp-1', cfdiIds: ['cfdi-1'] }]);
      const cached = queryClient.getQueryData<CfdiDocument[]>(['cfdis', 'comp-1']);
      expect(cached?.[0]?.polizaId).toBeNull();
      expect(cached?.[0]?.polizaFolio).toBeNull();
    } finally {
      (apiClient as unknown as Record<string, unknown>).getPolizas = origGetPolizas;
      (apiClient as unknown as Record<string, unknown>).createPoliza = origCreatePoliza;
    }
  });
});

describe('P1 Segmentos: businessSegmentId en auto-poliza y modales', () => {
  test('buildAutoPolizaPlan propaga businessSegmentId a movimientos y al plan cuando se proporciona', () => {
    const cfdi = makeCfdi();
    const withSeg = buildAutoPolizaPlan(cfdi, BASE_ACCOUNTS, { businessSegmentId: 'seg-norte' });
    expect(withSeg.isBalanced).toBe(true);
    expect(withSeg.businessSegmentId).toBe('seg-norte');
    expect(withSeg.movements.length).toBeGreaterThan(0);
    for (const mov of withSeg.movements) {
      expect(mov.businessSegmentId).toBe('seg-norte');
    }

    const withoutSeg = buildAutoPolizaPlan(cfdi, BASE_ACCOUNTS);
    expect(withoutSeg.businessSegmentId).toBeUndefined();
    for (const mov of withoutSeg.movements) {
      expect(mov.businessSegmentId).toBeUndefined();
    }
  });

  test('CfdiContabilizarModal y PolizaTemplatesModal exponen selector de businessSegmentId', () => {
    const cfdiModal = readFileSync('src/views/cfdi/CfdiContabilizarModal.tsx', 'utf8');
    expect(cfdiModal).toContain('auto-business-segment');
    expect(cfdiModal).toContain('businessSegmentId');

    const tplModal =
      readFileSync('src/views/polizas/PolizaTemplatesModal.tsx', 'utf8') +
      '\n' +
      readFileSync('src/views/polizas/PolizaTemplateRow.tsx', 'utf8');
    expect(tplModal).toContain('businessSegmentId');
    expect(tplModal).toContain('Segmento partida');
  });
});
