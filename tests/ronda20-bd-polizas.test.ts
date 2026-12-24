import { inactiveRegistry } from './padron-fixture';
import { describe, expect, spyOn, test } from 'bun:test';
import * as bankReview from '../src/lib/bank-review';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ConcentratedPolizaGroup } from '../src/shared/engine/auto-poliza-batch';
import {
  isUniqueFolioConflict,
  normalizeMexicoAccountingDate
} from '../src/lib/supabase/supabase-cfdi-poliza';
import { persistConcentratedPolizaGroupWithClient } from '../src/lib/supabase/supabase-cfdi-poliza-batch-helpers';
import { runBatchAutoPolizaWithClient } from '../src/lib/supabase/supabase-cfdi-poliza-batch';
import { buildCostOfSalesPolizaPayload } from '../src/views/fiscal-bancos/useInventarioCosto';

function makeMockSupabaseForBatch(options?: {
  onRpc?: (fn: string, args: Record<string, unknown>) => void;
  cfdiRows?: Array<Record<string, unknown>>;
  accountRows?: Array<Record<string, unknown>>;
}) {
  const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const cfdiRows = options?.cfdiRows ?? [];
  const accountRows = options?.accountRows ?? [];

  const client = {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      if (fn === 'bank_registry') return { data: inactiveRegistry, error: null };
      rpcCalls.push({ fn, args });
      options?.onRpc?.(fn, args);
      return { data: { id: (args.p_poliza as { id?: string })?.id ?? 'pol_mock', folio: 7 }, error: null };
    },
    from(table: string) {
      const state: { inIds?: string[] } = {};
      const builder: Record<string, unknown> = {};
      const chain = () => builder;
      for (const m of ['select', 'eq', 'is', 'order', 'limit', 'update', 'insert', 'delete']) {
        builder[m] = (colOrPayload?: unknown, val?: unknown) => {
          void colOrPayload;
          void val;
          return chain();
        };
      }
      builder.in = (_col: string, vals: string[]) => {
        state.inIds = vals;
        return chain();
      };
      builder.range = () => {
        if (table === 'accounts') return Promise.resolve({ data: accountRows, error: null });
        if (table === 'third_parties' || table === 'accounting_rules') {
          return Promise.resolve({ data: [], error: null });
        }
        return Promise.resolve({ data: [], error: null });
      };
      builder.maybeSingle = async () => ({ data: null, error: null });
      builder.single = async () => ({ data: cfdiRows[0] ?? null, error: null });
      builder.then = (resolve: (v: unknown) => unknown) => {
        if (table === 'cfdi_documents') {
          const rows = state.inIds
            ? cfdiRows.filter((r) => state.inIds!.includes(String(r.id)))
            : cfdiRows;
          return resolve({ data: rows, error: null });
        }
        if (table === 'period_locks') {
          return resolve({ data: [{ ejercicio: 2026, periodo: 3, is_locked: false }], error: null });
        }
        return resolve({ data: [], error: null });
      };
      return builder;
    }
  };

  return { client: client as unknown as SupabaseClient, rpcCalls };
}

describe('Ronda 20 - bd-polizas', () => {
  test('isUniqueFolioConflict no reintenta conflictos de uq_polizas_auto_company_cfdi', () => {
    expect(isUniqueFolioConflict(null)).toBe(false);
    expect(
      isUniqueFolioConflict({
        code: '23505',
        message: 'duplicate key value violates unique constraint "uq_polizas_auto_company_cfdi"'
      })
    ).toBe(false);
    expect(
      isUniqueFolioConflict({
        message: 'ERROR: duplicate key value violates unique constraint "UQ_POLIZAS_AUTO_COMPANY_CFDI"'
      })
    ).toBe(false);
    expect(
      isUniqueFolioConflict({
        code: '23505',
        message: 'duplicate key value violates unique constraint "uq_polizas_company_folio"'
      })
    ).toBe(true);
    expect(isUniqueFolioConflict({ code: '23505', message: 'duplicate key' })).toBe(true);
  });

  test('normalizeMexicoAccountingDate normaliza fechas calendario y timestamps con zona horaria', () => {
    expect(normalizeMexicoAccountingDate('2026-03-15')).toBe('2026-03-15');
    expect(normalizeMexicoAccountingDate('2026-03-15T12:00:00')).toBe('2026-03-15');
    // 2026-04-01T03:00:00Z es 2026-03-31 21:00 CST en México
    const normalized = normalizeMexicoAccountingDate('2026-04-01T03:00:00Z');
    expect(normalized).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  test('persistConcentratedPolizaGroupWithClient incluye business_segment_id y envía >200 partidas en un solo upsert_poliza_atomic', async () => {
    const { client, rpcCalls } = makeMockSupabaseForBatch();
    const movements = Array.from({ length: 240 }, (_, i) => ({
      accountId: i % 2 === 0 ? 'acc_gasto' : 'acc_prov',
      accountCode: i % 2 === 0 ? '601-01-001' : '201-01-001',
      accountName: i % 2 === 0 ? 'Gastos Generales' : 'Proveedores',
      referencia: `REF-${i}`,
      concepto: `Partida ${i}`,
      cargo: i % 2 === 0 ? 100 : 0,
      abono: i % 2 === 0 ? 0 : 100,
      cfdiUuid: `UUID-${Math.floor(i / 2)}`,
      rfcContraparte: 'XAXX010101000',
      cfdiTotal: 100,
      cfdiMoneda: 'MXN',
      cfdiTipoCambio: 1
    }));

    const grp: ConcentratedPolizaGroup = {
      groupKey: '2026-3::2026-03-15::EGRESO',
      polizaType: 'EGRESO',
      accountingDate: '2026-03-15',
      year: 2026,
      period: 3,
      concepto: 'Concentrada 240 partidas',
      cfdiIds: ['cfdi_1', 'cfdi_2'],
      cfdiUuids: ['UUID-0', 'UUID-1'],
      primaryUuid: 'UUID-0',
      movements
    };

    const poliza = await persistConcentratedPolizaGroupWithClient({
      client,
      companyId: 'comp_1',
      grp,
      groupingMode: 'BY_DAY',
      effectiveDedByCfdiId: new Map([
        ['cfdi_1', 100],
        ['cfdi_2', 100]
      ]),
      businessSegmentId: 'seg_norte'
    });

    expect(rpcCalls).toHaveLength(1);
    expect(rpcCalls[0]?.fn).toBe('upsert_poliza_atomic');
    const args = rpcCalls[0]!.args;
    const passedMovs = args.p_movements as Array<{ business_segment_id?: string | null }>;
    expect(passedMovs).toHaveLength(240);
    expect(passedMovs.every((m) => m.business_segment_id === 'seg_norte')).toBe(true);
    expect(args.p_cfdi_ids).toEqual(['cfdi_1', 'cfdi_2']);
    expect(poliza.movements).toHaveLength(240);
    expect(poliza.movements[0]?.businessSegmentId).toBe('seg_norte');
  });

  test('runBatchAutoPolizaWithClient en modo concentrado usa normalizeMexicoAccountingDate y propaga businessSegmentId', async () => {
    const cfdiRow = {
      id: 'cfdi_b1',
      company_id: 'comp_1',
      uuid: '11111111-1111-1111-1111-111111111111',
      tipo_comprobante: 'I',
      direction: 'RECIBIDO',
      emisor_rfc: 'PROV010101AAA',
      emisor_nombre: 'Proveedor Uno',
      receptor_rfc: 'EMP010101AAA',
      receptor_nombre: 'Empresa Uno',
      fecha: '2026-03-15T14:00:00Z',
      subtotal: 1000,
      iva: 160,
      total: 1160,
      moneda: 'MXN',
      tipo_cambio: 1,
      status_sat: 'VIGENTE',
      poliza_id: null
    };

    const accountRows = [
      {
        id: 'acc_gasto',
        company_id: 'comp_1',
        code: '601-01-001',
        name: 'Gastos Generales',
        parent_code: '601-00-000',
        type: 'GASTO',
        nature: 'DEUDORA',
        level: 3,
        is_affectable: true,
        sat_group_code: '601.01',
        currency: 'MXN',
        initial_balance: 0
      },
      {
        id: 'acc_iva',
        company_id: 'comp_1',
        code: '118-01-001',
        name: 'IVA Acreditable Pagado',
        parent_code: '118-00-000',
        type: 'ACTIVO',
        nature: 'DEUDORA',
        level: 3,
        is_affectable: true,
        sat_group_code: '118.01',
        currency: 'MXN',
        initial_balance: 0
      },
      {
        id: 'acc_prov',
        company_id: 'comp_1',
        code: '201-01-001',
        name: 'Proveedores Nacionales',
        parent_code: '201-00-000',
        type: 'PASIVO',
        nature: 'ACREEDORA',
        level: 3,
        is_affectable: true,
        sat_group_code: '201.01',
        currency: 'MXN',
        initial_balance: 0
      }
    ];

    const { client, rpcCalls } = makeMockSupabaseForBatch({ cfdiRows: [cfdiRow], accountRows });
    const res = await runBatchAutoPolizaWithClient(client, ['cfdi_b1'], {
      groupingMode: 'BY_DAY',
      businessSegmentId: 'seg_centro',
      operationAccountCode: '601-01-001',
      counterAccountCode: '201-01-001'
    });

    expect(res.failedCount).toBe(0);
    expect(res.count).toBe(1);
    expect(rpcCalls).toHaveLength(1);
    const pPoliza = rpcCalls[0]!.args.p_poliza as { fecha?: string };
    expect(pPoliza.fecha).toBe(normalizeMexicoAccountingDate(cfdiRow.fecha));
    const pMovs = rpcCalls[0]!.args.p_movements as Array<{ business_segment_id?: string | null }>;
    expect(pMovs.every((m) => m.business_segment_id === 'seg_centro')).toBe(true);
    expect(pPoliza).not.toHaveProperty('reviewStatus');

    const scope=spyOn(bankReview,'usesReview');
    try {
      for (const groupingMode of ['BY_DAY','PER_CFDI'] as const) {
        for (const active of [true,false]) {
          scope.mockResolvedValue(active);
          const batch = makeMockSupabaseForBatch({ cfdiRows: [cfdiRow], accountRows });
          const saved = await runBatchAutoPolizaWithClient(batch.client, ['cfdi_b1'], {
            groupingMode,operationAccountCode:'601-01-001',counterAccountCode:'201-01-001'
          });
          expect(saved.errors).toEqual([]);
          expect(saved.createdPolizas[0]?.reviewStatus).toBe(active ? 'BORRADOR' : 'APROBADA');
          const sent=batch.rpcCalls[0]!.args.p_poliza;
          if (active) expect(sent).toMatchObject({reviewStatus:'BORRADOR'});
          else expect(sent).not.toHaveProperty('reviewStatus');
        }
      }
      expect(scope).toHaveBeenCalledTimes(4);
      scope.mockRejectedValueOnce(Error('Acceso sin verificar'));
      const blocked = makeMockSupabaseForBatch({ cfdiRows: [cfdiRow], accountRows });
      await expect(runBatchAutoPolizaWithClient(blocked.client,['cfdi_b1'])).rejects.toThrow('Acceso sin verificar');
      expect(blocked.rpcCalls).toHaveLength(0);
    } finally {scope.mockRestore();}
  });

  test('buildCostOfSalesPolizaPayload incluye id si previousPolizaId existe y systemJobKey COSTO_VENTAS:year:period', () => {
    const basePlan = {
      companyId: 'comp_1',
      tipo: 'DIARIO' as const,
      fecha: '2026-03-31',
      concepto: 'Costo de Ventas Marzo 2026',
      origin: 'MANUAL' as const,
      totalCargo: 500,
      totalAbono: 500,
      movements: [
        { accountId: 'acc_cv', accountCode: '501-01-001', accountName: 'Costo de Ventas', referencia: 'CV', concepto: 'Costo', cargo: 500, abono: 0 },
        { accountId: 'acc_inv', accountCode: '115-01-001', accountName: 'Inventario', referencia: 'INV', concepto: 'Inventario', cargo: 0, abono: 500 }
      ]
    };

    const withPrev = buildCostOfSalesPolizaPayload({
      polizaPlan: basePlan,
      targetYear: 2026,
      targetPeriod: 3,
      previousPolizaId: 'pol_prev_123'
    });
    expect(withPrev.id).toBe('pol_prev_123');
    expect(withPrev.systemJobKey).toBe('COSTO_VENTAS:2026:3');

    const withoutPrev = buildCostOfSalesPolizaPayload({
      polizaPlan: basePlan,
      targetYear: 2026,
      targetPeriod: 3,
      previousPolizaId: null
    });
    expect('id' in withoutPrev).toBe(false);
    expect(withoutPrev.systemJobKey).toBe('COSTO_VENTAS:2026:3');
  });
});
