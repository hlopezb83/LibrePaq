import { inactiveRegistry } from './padron-fixture';
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SAMPLE_RECON } from './fiscal-bancos-datos';
import type { SupabaseClient } from '@supabase/supabase-js';
import { polizasAndCfdiApi } from '../src/lib/api/polizas-and-cfdi.api';
import { bankN1Api } from '../src/lib/api/bank-n1.api';
import { bankN1Client } from '../src/lib/bank-n1-client';
import { setClientReadOnlyMode } from '../src/lib/support-impersonation';
import { supabase } from '../src/lib/supabase';
import { insertForeignNoCfdiWithClient } from '../src/lib/supabase/supabase-cfdi-mappers';
import { runAutoPolizaFromCfdiWithClient } from '../src/lib/supabase/supabase-cfdi-poliza';
import { executeManualBankMatch } from '../src/lib/supabase/supabase-bank-validation';
import { supabaseBank } from '../src/lib/supabase/supabase-bank';
import { supabaseBankN1 } from '../src/lib/supabase/supabase-bank-n1';
import { supabasePolizas } from '../src/lib/supabase/supabase-polizas';
import { supabasePolizasReclassify } from '../src/lib/supabase/supabase-polizas-reclassify';
import { supabaseClosingAndVerification } from '../src/lib/supabase/supabase-closing-verification';
import { supabaseFiscalAndAssets } from '../src/lib/supabase/supabase-fiscal-assets';
import { supabaseFiscalWorkpaper } from '../src/lib/supabase/supabase-fiscal-workpaper';
import { supabaseCompaniesAndAccounts } from '../src/lib/supabase/supabase-companies-accounts';
import { supabaseReportsAndDashboard } from '../src/lib/supabase/supabase-reports-dashboard';

describe('Ronda 18 Ola 3: Cloud Atomicity, RPC Wiring, Segments & Bank N:M Parity', () => {
  let fetchSpy: ReturnType<typeof spyOn> | null = null;
  let fromSpy: ReturnType<typeof spyOn> | null = null;
  let rpcSpy: ReturnType<typeof spyOn> | null = null;

  beforeEach(() => {
    setClientReadOnlyMode(false);
  });

  afterEach(() => {
    setClientReadOnlyMode(false);
    fetchSpy?.mockRestore();
    fetchSpy = null;
    fromSpy?.mockRestore();
    fromSpy = null;
    rpcSpy?.mockRestore();
    rpcSpy = null;
  });

  test('[CR-13] polizasAndCfdiApi envia businessSegmentId y ejercicio explicito', async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (input: URL | RequestInfo, init?: RequestInit) => {
      calls.push({
        url: String(input),
        body: JSON.parse(String(init?.body || '{}')) as Record<string, unknown>
      });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch);

    await polizasAndCfdiApi.autoPolizaFromCfdi('cfdi_1', { businessSegmentId: 'seg_norte' });
    await polizasAndCfdiApi.closeYearPoliza('comp_1', 2025);

    expect(calls[0]?.url).toContain('/api/cfdis/cfdi_1/auto-poliza');
    expect(calls[0]?.body.businessSegmentId).toBe('seg_norte');
    expect(calls[1]?.url).toContain('/api/polizas/close-year');
    expect(calls[1]?.body).toEqual({ companyId: 'comp_1', ejercicio: 2025 });
  });

  test('[CR-13 & AL-14] runAutoPolizaFromCfdiWithClient persiste business_segment_id, normaliza fecha MX y hace rollback si falla poliza_cfdis', async () => {
    const insertedMovs: Array<Record<string, unknown>> = [];
    const deletedPolizas: Array<{ id: string; companyId?: string }> = [];
    const revertedCfdis: Array<{ id: string; companyId?: string }> = [];

    const makeBuilder = (table: string) => {
      const filters: Record<string, unknown> = {};
      let op: 'select' | 'insert' | 'update' | 'delete' = 'select';
      let payload: unknown = null;

      const exec = async () => {
        if (table === 'cfdi_documents' && op === 'select') {
          return {
            data: {
              id: 'cfdi_utc',
              company_id: 'comp_1',
              uuid: '11111111-1111-4111-8111-111111111111',
              fecha: '2026-11-01T02:00:00Z',
              tipo_comprobante: 'I',
              direction: 'RECIBIDO',
              emisor_rfc: 'PROV010101AAA',
              emisor_nombre: 'Proveedor SA',
              receptor_rfc: 'EMP010101AAA',
              receptor_nombre: 'Empresa SA',
              concepto_principal: 'Honorarios',
              moneda: 'MXN',
              tipo_cambio: 1,
              subtotal: 1000,
              iva_trasladado: 160,
              total: 1160,
              metodo_pago: 'PUE',
              status_sat: 'VIGENTE'
            },
            error: null
          };
        }
        if (table === 'accounts') {
          return {
            data: [
              { id: 'acc_bank', company_id: 'comp_1', code: '102-01-001', name: 'Bancos', type: 'ACTIVO', nature: 'DEUDORA', level: 3, is_affectable: true, sat_group_code: '102.01' },
              { id: 'acc_gasto', company_id: 'comp_1', code: '601-01-001', name: 'Gastos generales', type: 'GASTOS', nature: 'DEUDORA', level: 3, is_affectable: true, sat_group_code: '601.84' },
              { id: 'acc_iva', company_id: 'comp_1', code: '118-01-001', name: 'IVA acreditable', type: 'ACTIVO', nature: 'DEUDORA', level: 3, is_affectable: true, sat_group_code: '118.01' },
              { id: 'acc_prov', company_id: 'comp_1', code: '201-01-001', name: 'Proveedores', type: 'PASIVO', nature: 'ACREEDORA', level: 3, is_affectable: true, sat_group_code: '201.01' }
            ],
            error: null
          };
        }
        if (table === 'polizas' && op === 'select') return { data: [], error: null };
        if (table === 'polizas' && op === 'delete') {
          deletedPolizas.push({ id: String(filters.id), companyId: filters.company_id as string | undefined });
          return { data: [], error: null };
        }
        if (table === 'poliza_movements' && op === 'insert') {
          insertedMovs.push(...(payload as Array<Record<string, unknown>>));
          return { data: [], error: null };
        }
        if (table === 'cfdi_documents' && op === 'update') {
          const upd = payload as Record<string, unknown>;
          if (upd.poliza_id === null) {
            revertedCfdis.push({ id: String(filters.id), companyId: filters.company_id as string | undefined });
          }
          return { data: [{ id: 'cfdi_utc' }], error: null };
        }
        if (table === 'poliza_cfdis' && op === 'insert') {
          return { data: null, error: { message: 'FK_ERROR_POLIZA_CFDIS' } };
        }
        return { data: [], error: null };
      };

      const builder: Record<string, unknown> = {
        select: () => builder,
        insert: (p: unknown) => { op = 'insert'; payload = p; return builder; },
        update: (p: unknown) => { op = 'update'; payload = p; return builder; },
        delete: () => { op = 'delete'; return builder; },
        eq: (k: string, v: unknown) => { filters[k] = v; return builder; },
        is: () => builder,
        order: () => builder,
        limit: () => builder,
        range: () => exec(),
        maybeSingle: () => Promise.resolve({ data: null, error: null }),
        single: () => exec(),
        then: (res: (v: unknown) => void, rej?: (e: unknown) => void) => exec().then(res, rej)
      };
      return builder;
    };

    const mockClient = {
      rpc: async (fn: string) => fn === 'bank_registry' ? { data: inactiveRegistry, error: null }
        : { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } },
      from: (t: string) => makeBuilder(t)
    } as unknown as SupabaseClient;

    await expect(
      runAutoPolizaFromCfdiWithClient(mockClient, 'cfdi_utc', { businessSegmentId: 'seg_mx' })
    ).rejects.toThrow('FK_ERROR_POLIZA_CFDIS');

    expect(insertedMovs.length).toBeGreaterThan(0);
    expect(insertedMovs.every((m) => m.business_segment_id === 'seg_mx')).toBe(true);
    expect(revertedCfdis[0]).toEqual({ id: 'cfdi_utc', companyId: 'comp_1' });
    expect(deletedPolizas[0]?.companyId).toBe('comp_1');
  });

  test('[ME-05] insertForeignNoCfdiWithClient deriva UUID e ID deterministas sin numFactExt y bloquea duplicados', async () => {
    const inserted: Array<{ id: string; uuid: string }> = [];
    const makeMockClient = (existingUuids: Set<string>) =>
      ({
        from: (table: string) => {
          const filters: Record<string, unknown> = {};
          let insertRow: Record<string, unknown> = {};
          const builder = {
            select: () => builder,
            eq: (k: string, v: unknown) => {
              filters[k] = v;
              return builder;
            },
            maybeSingle: async () => {
              if (table === 'period_locks') return { data: { is_locked: false }, error: null };
              if (table === 'cfdi_documents') {
                const uuid = String(filters.uuid || '');
                return { data: existingUuids.has(uuid) ? { id: 'cfdi_dup' } : null, error: null };
              }
              return { data: null, error: null };
            },
            insert: (row: Record<string, unknown>) => {
              insertRow = row;
              if (table === 'cfdi_documents') {
                inserted.push({ id: String(row.id), uuid: String(row.uuid) });
                existingUuids.add(String(row.uuid));
              }
              return builder;
            },
            single: async () => ({
              data: {
                ...insertRow,
                poliza_id: null,
                status_sat: 'VIGENTE',
                is_foreign_no_cfdi: true
              },
              error: null
            })
          };
          return builder;
        }
      }) as unknown as SupabaseClient;

    const payload = {
      companyId: 'comp_1',
      isForeignNoCfdi: true as const,
      mode: 'EXTRANJERO' as const,
      counterpartyName: 'AWS Inc',
      conceptoPrincipal: 'Cloud hosting',
      moneda: 'USD',
      tipoCambio: 20,
      subtotal: 120,
      fecha: '2026-10-15'
    };

    const existing = new Set<string>();
    await insertForeignNoCfdiWithClient(makeMockClient(existing), payload, { rfc: 'EMP010101AAA', name: 'Empresa' });
    await expect(
      insertForeignNoCfdiWithClient(makeMockClient(existing), payload, { rfc: 'EMP010101AAA', name: 'Empresa' })
    ).rejects.toThrow(/DUPLICATE_CFDI_UUID/);
    await insertForeignNoCfdiWithClient(makeMockClient(new Set()), payload, { rfc: 'EMP010101AAA', name: 'Empresa' });

    expect(inserted).toHaveLength(2);
    expect(inserted[0]!.uuid).toBe(inserted[1]!.uuid);
    expect(inserted[0]!.id).toBe(inserted[1]!.id);
    expect(inserted[0]!.uuid.startsWith('EXT-20261015-')).toBe(true);
  });

  test('[CR-12] bankN1Client bloquea applyBankNmMatches en modo solo lectura y useConciliacionTabActions no importa supabaseBankN1', async () => {
    setClientReadOnlyMode(true);
    expect(() =>
      bankN1Client.applyBankNmMatches('comp_1', 'acc_1', [{ bankLineIds: ['l1', 'l2'], movementIds: ['m1'] }])
    ).toThrow(/solo lectura/i);

    const hookSource = readFileSync(
      resolve('src/views/fiscal-bancos/useConciliacionTabActions.ts'),
      'utf8'
    );
    expect(hookSource).not.toContain('supabase-bank-n1');
    expect(hookSource).toContain('bankN1Client.applyBankNmMatches');

    fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (input: URL | RequestInfo) => {
      expect(String(input)).toContain('/bank-reconciliation/n-to-m');
      return new Response(JSON.stringify({ appliedCount: 2, matchedLineIds: ['l1', 'l2'], matches: [], reconciliation: {} }), { status: 200 });
    }) as typeof fetch);
    const res = await bankN1Api.applyBankNmMatches('comp_1', 'acc_1', [{ bankLineIds: ['l1', 'l2'], movementIds: ['m1'] }]);
    expect(res.appliedCount).toBe(2);
  });

  test('[CR-12] executeManualBankMatch valida candado de periodo de la poliza del movimiento contable', async () => {
    if (!supabase) return;
    fromSpy = spyOn(supabase, 'from').mockImplementation((table: string) => {
      const filters: Record<string, unknown> = {};
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: (k: string, v: unknown) => { filters[k] = v; return builder; },
        neq: () => builder,
        in: () => builder,
        not: () => builder,
        limit: () => builder,
        order: () => builder,
        range: async () => ({ data: [], error: null }),
        maybeSingle: async () => {
          if (table === 'bank_statement_lines') {
            return {
              data: {
                company_id: 'comp_1',
                account_id: 'acc_bank',
                ejercicio: 2026,
                periodo: 10,
                cargo_banco: 0,
                abono_banco: 500,
                matched_movement_id: null
              },
              error: null
            };
          }
          if (table === 'period_locks') {
            return { data: { is_locked: Number(filters.periodo) === 9 }, error: null };
          }
          return { data: null, error: null };
        },
        then: (res: (v: unknown) => void) =>
          res({
            data:
              table === 'poliza_movements'
                ? [{ id: 'mov_1', poliza_id: 'pol_9', account_id: 'acc_bank', cargo: 500, abono: 0, polizas: { company_id: 'comp_1', ejercicio: 2026, periodo: 9 } }]
                : [],
            error: null
          })
      };
      return builder as never;
    });

    await expect(executeManualBankMatch('line_10', 'mov_1')).rejects.toThrow(/CERRADO con candado fiscal/i);
  });

  test('[CR-12] supabaseBankN1.applyBankNmMatches usa RPC apply_bank_nm_matches_atomic', async () => {
    if (!supabase) return;
    const getCompSpy = spyOn(supabaseCompaniesAndAccounts, 'getCompanies').mockResolvedValue([
      { id: 'comp_1', name: 'Test', rfc: 'EMP010101AAA', regimenFiscal: '601', currentYear: 2026, currentPeriod: 10, createdAt: '' } as never
    ]);
    const reconSpy = spyOn(supabaseBank, 'getBankReconciliation').mockResolvedValue({
      account: { id: 'acc_bank', companyId: 'comp_1', code: '102-01-001', name: 'Bancos', parentCode: '102', type: 'ACTIVO', nature: 'DEUDORA', level: 3, isAffectable: true, satGroupCode: '102.01', currency: 'MXN', initialBalance: 0, initialBalanceComputed: 0, periodCharges: 0, periodCredits: 0, finalBalance: 0 },
      ejercicio: 2026,
      periodo: 10,
      statementLines: [
        { id: 'l1', companyId: 'comp_1', accountId: 'acc_bank', fecha: '2026-10-05', ejercicio: 2026, periodo: 10, referencia: 'R1', descripcion: 'D1', cargoBanco: 0, abonoBanco: 100, matchedMovementId: null, matchedPolizaFolio: null },
        { id: 'l2', companyId: 'comp_1', accountId: 'acc_bank', fecha: '2026-10-06', ejercicio: 2026, periodo: 10, referencia: 'R2', descripcion: 'D2', cargoBanco: 0, abonoBanco: 200, matchedMovementId: null, matchedPolizaFolio: null }
      ],
      bookMovements: [
        { movementId: 'm1', polizaId: 'p1', polizaFolio: 'I-1', fecha: '2026-10-06', concepto: 'C', referencia: 'R', cargoContable: 300, abonoContable: 0, isMatched: false }
      ],
      summary: { saldoInicialLibros: 0, saldoFinalLibros: 0, totalDepositosBanco: 300, totalRetirosBanco: 0, movimientosConciliados: 0, movimientosPendientesBanco: 2, movimientosPendientesLibros: 1, saldoBancoCierre: null }
    });

    fromSpy = spyOn(supabase, 'from').mockImplementation((table: string) => {
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: () => builder,
        in: () => builder,
        not: () => builder,
        order: () => builder,
        range: async () => ({ data: [], error: null }),
        maybeSingle: async () => ({ data: null, error: null }),
        then: (res: (v: unknown) => void) =>
          res({
            data:
              table === 'poliza_movements'
                ? [{ id: 'm1', poliza_id: 'p1', account_id: 'acc_bank', cargo: 300, abono: 0, polizas: { company_id: 'comp_1', ejercicio: 2026, periodo: 10 } }]
                : [],
            error: null
          })
      };
      return builder as never;
    });

    rpcSpy = spyOn(supabase, 'rpc').mockResolvedValue({
      data: { appliedCount: 2, matchedLineIds: ['l1', 'l2'] },
      error: null
    } as never);

    try {
      const out = await supabaseBankN1.applyBankNmMatches('comp_1', 'acc_bank', [{ bankLineIds: ['l1', 'l2'], movementIds: ['m1'] }], 2026, 10);
      expect(rpcSpy).toHaveBeenCalledWith('apply_bank_nm_matches_atomic', {
        p_company_id: 'comp_1',
        p_pairs: [{ bankLineIds: ['l1', 'l2'], movementIds: ['m1'] }]
      });
      expect(out.appliedCount).toBe(2);
      expect(out.matchedLineIds).toEqual(['l1', 'l2']);
    } finally {
      getCompSpy.mockRestore();
      reconSpy.mockRestore();
    }
  });

  test('[CR-12] la conciliación transaccional no crea ni borra asientos por separado ante una colisión', async () => {
    if (!supabase) return;
    const accSpy = spyOn(supabaseCompaniesAndAccounts, 'getAccounts').mockResolvedValue([
      { id: 'acc_bank', companyId: 'comp_1', code: '102-01-001', name: 'Bancos', parentCode: '102', type: 'ACTIVO', nature: 'DEUDORA', level: 3, isAffectable: true, satGroupCode: '102.01', currency: 'MXN', initialBalance: 0, initialBalanceComputed: 0, periodCharges: 0, periodCredits: 0, finalBalance: 0 },
      { id: 'acc_cli', companyId: 'comp_1', code: '105-01-001', name: 'Clientes', parentCode: '105', type: 'ACTIVO', nature: 'DEUDORA', level: 3, isAffectable: true, satGroupCode: '105.01', currency: 'MXN', initialBalance: 0, initialBalanceComputed: 0, periodCharges: 0, periodCredits: 0, finalBalance: 0 },
      { id: 'acc_iva_c', companyId: 'comp_1', code: '208-01-001', name: 'IVA Trasladado Cobrado', parentCode: '208', type: 'PASIVO', nature: 'ACREEDORA', level: 3, isAffectable: true, satGroupCode: '208.01', currency: 'MXN', initialBalance: 0, initialBalanceComputed: 0, periodCharges: 0, periodCredits: 0, finalBalance: 0 }
    ]);
    const createSpy = spyOn(supabasePolizas, 'createPoliza').mockResolvedValue({
      id: 'pol_tmp',
      companyId: 'comp_1',
      tipo: 'INGRESO',
      folio: 1,
      fecha: '2026-10-10',
      ejercicio: 2026,
      periodo: 10,
      concepto: 'Cobro',
      cfdiUuid: null,
      cfdiUuids: [],
      origin: 'MANUAL',
      totalCargos: 100,
      totalAbonos: 100,
      isBalanced: true,
      createdAt: '',
      movements: [
        { id: 'mov_bank', polizaId: 'pol_tmp', accountId: 'acc_bank', accountCode: '102-01-001', accountName: 'Bancos', referencia: '', concepto: 'Cobro', cargo: 100, abono: 0, cfdiUuid: null }
      ]
    });
    const delSpy = spyOn(supabasePolizas, 'deletePoliza').mockResolvedValue({ deleted: true });

    fromSpy = spyOn(supabase, 'from').mockImplementation((table: string) => {
      let op = 'select';
      const builder: Record<string, unknown> = {
        select: () => builder,
        update: () => { op = 'update'; return builder; },
        eq: () => builder,
        is: () => builder,
        maybeSingle: async () =>
          table === 'bank_statement_lines'
            ? { data: { id: 'line_1', company_id: 'comp_1', account_id: 'acc_bank', ejercicio: 2026, periodo: 10, fecha: '2026-10-10', cargo_banco: 0, abono_banco: 100, referencia: 'R', descripcion: 'D', matched_movement_id: null }, error: null }
            : { data: null, error: null },
        then: (res: (v: unknown) => void) =>
          res({ data: op === 'update' ? [] : null, error: null })
      };
      return builder as never;
    });

    const recon = spyOn(supabaseBank, 'getBankReconciliation').mockResolvedValue(SAMPLE_RECON);
    const rpc = spyOn(supabase, 'rpc').mockImplementationOnce(() => Promise.resolve({
      data: null, error: { message: 'El movimiento fue conciliado concurrentemente.' }
    }) as never).mockImplementationOnce(() => Promise.resolve({
      data: null, error: null
    }) as never).mockImplementation(() => Promise.resolve({
      data: { id: 'pol_1', reused: true }, error: null
    }) as never);
    try {
      await expect(supabaseBank.createPolizaFromBankLine('line_1', { counterAccountCode: '105-01-001', desglosarIva: false })).rejects.toThrow(/concurrentemente/i);
      expect(rpc.mock.calls[0]?.[0]).toBe('erp_post_bank_line');
      await expect(supabaseBank.createPolizaFromBankLine('line_1', { counterAccountCode: '105-01-001',
        desglosarIva: false })).rejects.toThrow(/confirmación/);
      expect(recon).not.toHaveBeenCalled();
      const posted = await supabaseBank.createPolizaFromBankLine('line_1', { counterAccountCode: '105-01-001', desglosarIva: false });
      expect(posted).toEqual({ createdPolizaId: 'pol_1', reconciliation: SAMPLE_RECON });
      recon.mockRejectedValueOnce(new Error('503'));
      await expect(supabaseBank.createPolizaFromBankLine('line_1', { counterAccountCode: '105-01-001',
        desglosarIva: false })).rejects.toThrow(/quedó conciliada/);
      expect(recon).toHaveBeenCalledWith('comp_1', 'acc_bank', 2026, 10);
      expect(createSpy).not.toHaveBeenCalled();
      expect(delSpy).not.toHaveBeenCalled();
    } finally {
      rpc.mockRestore();
      recon.mockRestore();
      accSpy.mockRestore();
      createSpy.mockRestore();
      delSpy.mockRestore();
    }
  });

  test('[CR-12] system_job_key unicos en CIERRE_ANUAL, DEPRECIATION, TAX_PROVISION, EXCHANGE_FLUCTUATION y pre-validacion en reclassify', async () => {
    const jobKeys: Array<string | null | undefined> = [];
    const createSpy = spyOn(supabasePolizas, 'createPoliza').mockImplementation(async (p) => {
      jobKeys.push(p.systemJobKey);
      return {
        id: 'pol_sys',
        companyId: p.companyId,
        tipo: p.tipo,
        folio: 1,
        fecha: p.fecha,
        ejercicio: p.ejercicio ?? 2026,
        periodo: p.periodo ?? 10,
        concepto: p.concepto,
        cfdiUuid: null,
        cfdiUuids: [],
        origin: p.origin ?? 'MANUAL',
        totalCargos: 100,
        totalAbonos: 100,
        isBalanced: true,
        createdAt: '',
        movements: []
      };
    });
    const compSpy = spyOn(supabaseCompaniesAndAccounts, 'getCompanies').mockResolvedValue([
      { id: 'comp_1', name: 'Test', rfc: 'EMP010101AAA', regimenFiscal: '601', currentYear: 2026, currentPeriod: 10, createdAt: '' } as never
    ]);
    const accSpy = spyOn(supabaseCompaniesAndAccounts, 'getAccounts').mockResolvedValue([
      { id: 'a_res', companyId: 'comp_1', code: '305-01-001', name: 'Resultado', parentCode: '305', type: 'CAPITAL', nature: 'ACREEDORA', level: 3, isAffectable: true, satGroupCode: '305.01', currency: 'MXN', initialBalance: 0, initialBalanceComputed: 0, periodCharges: 0, periodCredits: 0, finalBalance: 0 },
      { id: 'a_ing', companyId: 'comp_1', code: '401-01-001', name: 'Ventas', parentCode: '401', type: 'INGRESOS', nature: 'ACREEDORA', level: 3, isAffectable: true, satGroupCode: '401.01', currency: 'MXN', initialBalance: 0, initialBalanceComputed: 0, periodCharges: 0, periodCredits: 100, finalBalance: 100 },
      { id: 'a_dep_g', companyId: 'comp_1', code: '601-01-006', name: 'Depreciacion', parentCode: '601', type: 'GASTOS', nature: 'DEUDORA', level: 3, isAffectable: true, satGroupCode: '601.74', currency: 'MXN', initialBalance: 0, initialBalanceComputed: 0, periodCharges: 0, periodCredits: 0, finalBalance: 0 },
      { id: 'a_dep_a', companyId: 'comp_1', code: '171-01-001', name: 'Dep Acum', parentCode: '171', type: 'ACTIVO', nature: 'ACREEDORA', level: 3, isAffectable: true, satGroupCode: '171.01', currency: 'MXN', initialBalance: 0, initialBalanceComputed: 0, periodCharges: 0, periodCredits: 0, finalBalance: 0 },
      { id: 'a_isr_g', companyId: 'comp_1', code: '611-01-001', name: 'ISR', parentCode: '611', type: 'GASTOS', nature: 'DEUDORA', level: 3, isAffectable: true, satGroupCode: '611.01', currency: 'MXN', initialBalance: 0, initialBalanceComputed: 0, periodCharges: 0, periodCredits: 0, finalBalance: 0 },
      { id: 'a_isr_p', companyId: 'comp_1', code: '213-01-001', name: 'ISR x Pagar', parentCode: '213', type: 'PASIVO', nature: 'ACREEDORA', level: 3, isAffectable: true, satGroupCode: '213.01', currency: 'MXN', initialBalance: 0, initialBalanceComputed: 0, periodCharges: 0, periodCredits: 0, finalBalance: 0 },
      { id: 'a_fx_p', companyId: 'comp_1', code: '701-01-001', name: 'Perdida Cambiaria', parentCode: '701', type: 'GASTOS', nature: 'DEUDORA', level: 3, isAffectable: true, satGroupCode: '701.01', currency: 'MXN', initialBalance: 0, initialBalanceComputed: 0, periodCharges: 0, periodCredits: 0, finalBalance: 0 },
      { id: 'a_fx_u', companyId: 'comp_1', code: '702-01-001', name: 'Utilidad Cambiaria', parentCode: '702', type: 'INGRESOS', nature: 'ACREEDORA', level: 3, isAffectable: true, satGroupCode: '702.01', currency: 'MXN', initialBalance: 0, initialBalanceComputed: 0, periodCharges: 0, periodCredits: 0, finalBalance: 0 },
      { id: 'a_iva_c', companyId: 'comp_1', code: '208-01-001', name: 'IVA Cobrado', parentCode: '208', type: 'PASIVO', nature: 'ACREEDORA', level: 3, isAffectable: true, satGroupCode: '208.01', currency: 'MXN', initialBalance: 0, initialBalanceComputed: 0, periodCharges: 0, periodCredits: 0, finalBalance: 0 },
      { id: 'a_iva_a', companyId: 'comp_1', code: '118-01-001', name: 'IVA Acreditable', parentCode: '118', type: 'ACTIVO', nature: 'DEUDORA', level: 3, isAffectable: true, satGroupCode: '118.01', currency: 'MXN', initialBalance: 0, initialBalanceComputed: 0, periodCharges: 0, periodCredits: 0, finalBalance: 0 },
      { id: 'a_iva_p', companyId: 'comp_1', code: '213-02-001', name: 'IVA x Pagar', parentCode: '213', type: 'PASIVO', nature: 'ACREEDORA', level: 3, isAffectable: true, satGroupCode: '213.02', currency: 'MXN', initialBalance: 0, initialBalanceComputed: 0, periodCharges: 0, periodCredits: 0, finalBalance: 0 },
      { id: 'a_usd_b', companyId: 'comp_1', code: '102-02-001', name: 'Bancos USD', parentCode: '102', type: 'ACTIVO', nature: 'DEUDORA', level: 3, isAffectable: true, satGroupCode: '102.02', currency: 'USD', initialBalance: 0, initialBalanceComputed: 0, periodCharges: 0, periodCredits: 0, finalBalance: 0 }
    ]);
    const repSpy = spyOn(supabaseReportsAndDashboard, 'getReports').mockResolvedValue({
      trialBalance: [
        { id: 'a_res', companyId: 'comp_1', code: '305-01-001', name: 'Resultado', parentCode: '305', type: 'CAPITAL', nature: 'ACREEDORA', level: 3, isAffectable: true, satGroupCode: '305.01', currency: 'MXN', initialBalance: 0, initialBalanceComputed: 0, periodCharges: 0, periodCredits: 0, finalBalance: 0 },
        { id: 'a_ing', companyId: 'comp_1', code: '401-01-001', name: 'Ventas', parentCode: '401', type: 'INGRESOS', nature: 'ACREEDORA', level: 3, isAffectable: true, satGroupCode: '401.01', currency: 'MXN', initialBalance: 0, initialBalanceComputed: 0, periodCharges: 0, periodCredits: 100, finalBalance: 100 }
      ],
      balanceSheet: {} as never,
      incomeStatement: {} as never
    } as never);
    const getPolSpy = spyOn(supabasePolizas, 'getPolizas').mockResolvedValue([]);
    const getFaSpy = spyOn(supabaseFiscalAndAssets, 'getFixedAssets').mockResolvedValue({
      assets: [
        { id: 'fa_1', companyId: 'comp_1', codigo: 'EQ-01', nombre: 'Laptop', categoria: 'COMPUTO', fechaAdquisicion: '2026-01-15', montoOriginalInversion: 12000, tasaAnualPct: 30, mesesDepreciadosPrevios: 0, inpcAdquisicion: 130, inpcMedioPeriodo: 136, cuentaActivoCode: '156-01-001', cuentaDepAcumCode: '171-01-001', cuentaGastoDepCode: '601-01-006', estatus: 'ACTIVO', depreciacionMensualContable: 300, depreciacionMensualFiscal: 313.85, depreciacionAcumulada: 0, valorNetoEnLibros: 12000, factorActualizacion: 1.0462, creadoEn: '' } as never
      ],
      totals: { totalMoi: 12000, totalDepreciacionMensualContable: 300, totalDepreciacionMensualFiscal: 313.85, totalDepreciacionAcumulada: 0, totalValorNetoEnLibros: 12000 }
    });
    const wpSpy = spyOn(supabaseFiscalWorkpaper, 'getFiscalWorkpaper').mockResolvedValue({
      company: { rfc: 'EMP010101AAA', regimenFiscal: '601' },
      ejercicio: 2026,
      periodo: 10,
      isrProvisional: { isrNetoAPagar: 500 },
      ivaDefinitivo: { ivaPorPagar: 0, ivaAFavor: 0, ivaRetenidoAcreditable: 0 },
      fluctuacionCambiaria: { diferenciaCambiariaMxn: 150, tipoCambioDofCierre: 20, saldoMonedaExtranjeraUsd: 100 }
    } as never);

    if (supabase) {
      fromSpy = spyOn(supabase, 'from').mockImplementation((table: string) => {
        const builder: Record<string, unknown> = {
          select: () => builder,
          update: () => builder,
          eq: () => builder,
          in: () => builder,
          lte: () => builder,
          order: () => builder,
          range: async () => ({ data: [], error: null }),
          maybeSingle: async () => ({ data: null, error: null }),
          then: (res: (v: unknown) => void) => res({ data: table === 'polizas' ? [] : [], error: null })
        };
        return builder as never;
      });
    }

    try {
      await supabaseClosingAndVerification.closeYearPoliza('comp_1', false, 2025);
      await supabaseFiscalAndAssets.generateDepreciationPoliza('comp_1', 2026, 10);
      await supabaseFiscalWorkpaper.generateTaxProvisionPoliza('comp_1', 2026, 10);
      await supabaseFiscalWorkpaper.generateExchangePoliza('comp_1', 2026, 10);

      expect(jobKeys).toEqual([
        'CIERRE_ANUAL:2025',
        'DEPRECIATION:2026-10',
        'TAX_PROVISION:2026-10',
        'EXCHANGE_FLUCTUATION:2026-10'
      ]);
    } finally {
      createSpy.mockRestore();
      compSpy.mockRestore();
      accSpy.mockRestore();
      repSpy.mockRestore();
      getPolSpy.mockRestore();
      getFaSpy.mockRestore();
      wpSpy.mockRestore();
    }

    if (supabase) {
      let movUpdated = false;
      fromSpy = spyOn(supabase, 'from').mockImplementation((table: string) => {
        const filters: Record<string, unknown> = {};
        let op = 'select';
        const builder: Record<string, unknown> = {
          select: () => builder,
          update: () => { op = 'update'; if (table === 'poliza_movements') movUpdated = true; return builder; },
          eq: (k: string, v: unknown) => { filters[k] = v; return builder; },
          in: () => builder,
          gte: () => builder,
          lte: () => builder,
          order: () => builder,
          range: async () => ({
            data: table === 'poliza_movements' ? [{ id: 'm_1', poliza_id: 'p_1', polizas: { periodo: 10 } }] : [],
            error: null
          }),
          maybeSingle: async () =>
            table === 'period_locks'
              ? { data: { is_locked: Number(filters.periodo) === 11 }, error: null }
              : { data: null, error: null },
          then: (res: (v: unknown) => void) => {
            if (table === 'accounts') {
              return res({
                data: [
                  { id: 'acc_1', code: '601-01-001', name: 'G1', is_affectable: true },
                  { id: 'acc_2', code: '601-01-002', name: 'G2', is_affectable: true }
                ],
                error: null
              });
            }
            if (table === 'bank_statement_lines' && op === 'select') {
              return res({ data: [{ ejercicio: 2026, periodo: 11 }], error: null });
            }
            return res({ data: [], error: null });
          }
        };
        return builder as never;
      });

      await expect(
        supabasePolizasReclassify.reclassifyAccountMovements({
          companyId: 'comp_1',
          fromAccountId: 'acc_1',
          toAccountId: 'acc_2',
          ejercicio: 2026
        })
      ).rejects.toThrow(/CERRADO con candado fiscal/i);
      expect(movUpdated).toBe(false);
    }
  });
});
