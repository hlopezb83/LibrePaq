import { readView } from './vistas-codigo';
import { readPolizaComponent } from './polizas-codigo';
import { readVaultComponent } from './cfdi-codigo';
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { QueryClient } from '@tanstack/react-query';
import { setGuestDemoMode } from '../src/lib/sandbox/guest-demo-mode';
import { endSupportSession, setClientReadOnlyMode } from '../src/lib/support-impersonation';
import { localApiClient } from '../src/lib/api-client';
import { supabaseCloudApi } from '../src/lib/supabase/supabase-client-facade';
import { supabase } from '../src/lib/supabase';
import { reverseCancelledCfdiPolizas } from '../src/lib/services/cfdi-reversal.service';
import { POLIZA_INVALIDATION_SCOPES } from '../src/views/polizas/usePolizasMutations';
import type { CfdiDocument, Poliza } from '../src/shared/types';

function makePoliza(overrides: Partial<Poliza> & { reversedPolizaId?: string | null } = {}): Poliza {
  return {
    id: 'pol-orig-1',
    companyId: 'comp-1',
    tipo: 'EGRESO',
    folio: 7,
    fecha: '2025-12-15',
    ejercicio: 2025,
    periodo: 12,
    concepto: 'Compra proveedor',
    cfdiUuid: 'UUID-CANC-1',
    cfdiUuids: ['UUID-CANC-1'],
    origin: 'ADD_AUTO',
    totalCargos: 1160,
    totalAbonos: 1160,
    isBalanced: true,
    createdAt: '2025-12-15T12:00:00Z',
    movements: [
      {
        id: 'm1',
        polizaId: 'pol-orig-1',
        accountId: 'acc-1',
        accountCode: '601-01-001',
        accountName: 'Gastos',
        referencia: 'E-7',
        concepto: 'Compra',
        cargo: 1000,
        abono: 0,
        cfdiUuid: 'UUID-CANC-1'
      },
      {
        id: 'm2',
        polizaId: 'pol-orig-1',
        accountId: 'acc-2',
        accountCode: '102-01-001',
        accountName: 'Bancos',
        referencia: 'E-7',
        concepto: 'Banco',
        cargo: 0,
        abono: 1000,
        cfdiUuid: 'UUID-CANC-1'
      }
    ],
    ...overrides
  };
}

function makeCfdi(overrides: Partial<CfdiDocument> = {}): CfdiDocument {
  return {
    id: 'cfdi-1',
    companyId: 'comp-1',
    uuid: 'UUID-CANC-1',
    fecha: '2025-12-15',
    tipoComprobante: 'I',
    direction: 'RECIBIDO',
    serie: 'A',
    folio: '101',
    emisorRfc: 'AAA010101AAA',
    emisorNombre: 'Proveedor SA',
    receptorRfc: 'BBB010101BBB',
    receptorNombre: 'Empresa SA',
    conceptoPrincipal: 'Servicio',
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
    statusSat: 'CANCELADO',
    polizaId: 'pol-orig-1',
    xmlRaw: '',
    ...overrides
  };
}

describe('Ronda 18 Ola 3: UI Submit Locks, Reversals, Segments & Cancelación En Proceso', () => {
  const spies: Array<{ mockRestore: () => void }> = [];

  beforeEach(() => {
    setGuestDemoMode(false);
    setClientReadOnlyMode(false);
    endSupportSession();
  });

  afterEach(() => {
    while (spies.length > 0) {
      spies.pop()?.mockRestore();
    }
    setGuestDemoMode(false);
    setClientReadOnlyMode(false);
    endSupportSession();
  });

  test('[CR-11] reverseCancelledCfdiPolizas detecta reversedPolizaId aunque sea de otro ejercicio y no duplica', async () => {
    const origPol = makePoliza({ id: 'pol-2025', ejercicio: 2025, periodo: 12 });
    const revPol2026 = makePoliza({
      id: 'pol-rev-2026',
      ejercicio: 2026,
      periodo: 2,
      concepto: 'Otro concepto distinto',
      cfdiUuid: null,
      cfdiUuids: [],
      movements: [],
      reversedPolizaId: 'pol-2025'
    });

    let createCount = 0;
    const unlinkCalls: Array<{ companyId: string; cfdiIds: string[] }> = [];
    const toast = { success: () => {}, info: () => {}, warning: () => {}, error: () => {} };
    const qc = new QueryClient();

    const count = await reverseCancelledCfdiPolizas({
      companyId: 'comp-1',
      currentYear: 2026,
      currentPeriod: 2,
      isPeriodLocked: false,
      isReadOnlyClient: false,
      targetCfdis: [makeCfdi({ polizaId: 'pol-2025' })],
      queryClient: qc,
      getPolizasFn: async () => [origPol, revPol2026],
      createPolizaFn: async () => {
        createCount += 1;
        return revPol2026;
      },
      unlinkCfdiPolizas: async (companyId, cfdiIds) => {
        unlinkCalls.push({ companyId, cfdiIds });
      },
      toast
    });

    expect(count).toBe(0);
    expect(createCount).toBe(0);
    expect(unlinkCalls).toEqual([{ companyId: 'comp-1', cfdiIds: ['cfdi-1'] }]);
  });

  test('[CR-11] reverseCancelledCfdiPolizas pasa reversedPolizaId vía apiClient y supabaseCloudApi llama rpc unlink_reversed_cancelled_cfdis_atomic', async () => {
    const origPol = makePoliza({ id: 'pol-orig-99' });
    const createdRev = makePoliza({ id: 'pol-rev-100', folio: 12, ejercicio: 2026, periodo: 3 });

    const createdDrafts: Array<Record<string, unknown>> = [];
    const unlinkApiCalls: Array<{ companyId: string; cfdiIds: string[]; reversePolizaId?: string }> = [];
    const mockUnlink = async (companyId: string, cfdiIds: string[], reversePolizaId?: string) => {
      unlinkApiCalls.push({ companyId, cfdiIds, reversePolizaId });
      return { unlinkedCount: cfdiIds.length };
    };
    const cloudUnlinkSpy = spyOn(supabaseCloudApi, 'unlinkReversedCancelledCfdis').mockImplementation(mockUnlink);
    spies.push(
      spyOn(localApiClient, 'unlinkReversedCancelledCfdis').mockImplementation(mockUnlink),
      cloudUnlinkSpy
    );

    const toast = { success: () => {}, info: () => {}, warning: () => {}, error: () => {} };
    const qc = new QueryClient();

    const count = await reverseCancelledCfdiPolizas({
      companyId: 'comp-1',
      currentYear: 2026,
      currentPeriod: 3,
      isPeriodLocked: false,
      isReadOnlyClient: false,
      targetCfdis: [makeCfdi({ id: 'cfdi-99', polizaId: 'pol-orig-99' })],
      queryClient: qc,
      getPolizasFn: async () => [origPol],
      createPolizaFn: async (draft: unknown) => {
        createdDrafts.push(draft as Record<string, unknown>);
        return createdRev;
      },
      toast
    });
    cloudUnlinkSpy.mockRestore();

    expect(count).toBe(1);
    expect(createdDrafts.length).toBe(1);
    expect(createdDrafts[0]?.reversedPolizaId).toBe('pol-orig-99');
    expect(unlinkApiCalls).toEqual([
      { companyId: 'comp-1', cfdiIds: ['cfdi-99'], reversePolizaId: 'pol-rev-100' }
    ]);

    if (supabase) {
      const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
      spies.push(
        spyOn(supabase, 'rpc').mockImplementation((async (fn: string, args?: unknown) => {
          rpcCalls.push({ fn, args: (args ?? {}) as Record<string, unknown> });
          return { data: { unlinkedCount: 1 }, error: null };
        }) as unknown as typeof supabase.rpc)
      );
      await supabaseCloudApi.unlinkReversedCancelledCfdis('comp-1', ['cfdi-99'], 'pol-rev-100');
      expect(rpcCalls).toEqual([
        {
          fn: 'unlink_reversed_cancelled_cfdis_atomic',
          args: {
            p_company_id: 'comp-1',
            p_cfdi_ids: ['cfdi-99'],
            p_reverse_poliza_id: 'pol-rev-100'
          }
        }
      ]);
    }
  });

  test('[CR-11] reverseCancelledCfdiPolizas propaga error si apiClient o rpc unlink_reversed_cancelled_cfdis_atomic falla', async () => {
    const origPol = makePoliza({ id: 'pol-orig-err' });
    const createdRev = makePoliza({ id: 'pol-rev-err', folio: 13 });

    const cloudErrSpy = spyOn(supabaseCloudApi, 'unlinkReversedCancelledCfdis').mockRejectedValue(
      new Error('PERIOD_LOCKED: fallo RPC')
    );
    spies.push(
      spyOn(localApiClient, 'unlinkReversedCancelledCfdis').mockRejectedValue(
        new Error('PERIOD_LOCKED: fallo RPC')
      ),
      cloudErrSpy
    );

    const toast = { success: () => {}, info: () => {}, warning: () => {}, error: () => {} };
    await expect(
      reverseCancelledCfdiPolizas({
        companyId: 'comp-1',
        currentYear: 2026,
        currentPeriod: 3,
        isPeriodLocked: false,
        isReadOnlyClient: false,
        targetCfdis: [makeCfdi({ id: 'cfdi-err', polizaId: 'pol-orig-err' })],
        queryClient: new QueryClient(),
        getPolizasFn: async () => [origPol],
        createPolizaFn: async () => createdRev,
        toast
      })
    ).rejects.toThrow('PERIOD_LOCKED: fallo RPC');
    cloudErrSpy.mockRestore();

    if (supabase) {
      spies.push(
        spyOn(supabase, 'rpc').mockResolvedValue({
          data: null,
          error: { message: 'PERIOD_LOCKED: fallo RPC' }
        } as never)
      );
      await expect(
        supabaseCloudApi.unlinkReversedCancelledCfdis('comp-1', ['cfdi-err'], 'pol-rev-err')
      ).rejects.toThrow('PERIOD_LOCKED: fallo RPC');
    }
  });

  test('[CR-12] useSubmitLock existe con useRef<boolean> y se aplica en los 14 handlers críticos', () => {
    const lockSrc = readFileSync('src/hooks/useSubmitLock.ts', 'utf8');
    expect(lockSrc).toContain('useRef(false)');
    expect(lockSrc).toContain('tryAcquire');
    expect(lockSrc).toContain('runLocked');

    const guardedFiles = [
      'src/views/polizas/PolizaEditorModal.tsx',
      'src/views/cfdi/CfdiContabilizarModal.tsx',
      'src/views/polizas/PolizaImportModal.tsx',
      'src/views/fiscal-bancos/ActivosFijosBajaModal.tsx',
      'src/views/fiscal-bancos/BankLinePolizaModal.tsx',
      'src/views/fiscal-bancos/BankPdfImportModal.tsx',
      'src/views/fiscal-bancos/useBancosCsvAndManualForm.ts',
      'src/views/AddCfdiView.tsx',
      'src/views/cfdi/useCfdiUploadAndExport.ts',
      'src/views/fiscal-bancos/PapelDia17Tab.tsx',
      'src/views/fiscal-bancos/ActivosFijosTab.tsx',
      'src/views/fiscal-bancos/NominaImssTab.tsx',
      'src/views/reportes/DeclaracionAnualLossesCard.tsx',
      'src/views/reportes/DeclaracionAnualInputsCard.tsx'
    ];
    for (const file of guardedFiles) {
      const content = readFileSync(file, 'utf8');
      expect(content).toContain('useSubmitLock');
    }
  });

  test('[CR-13, AL-08, AL-10, ME-07] propagación de segmentos, advertencia cancelación en proceso/PPD, ejercicio e invalidaciones', () => {
    const modalSrc = readVaultComponent('CfdiContabilizarModal');
    expect(modalSrc).toContain("setBusinessSegmentId('')");
    expect(modalSrc).toContain('selectedCfdi?.id');
    expect(modalSrc).toContain('/en proceso/i');
    expect(modalSrc).toContain("c.statusSat === 'CANCELADO' && c.metodoPago === 'PPD'");
    expect(modalSrc).toContain('cfdi-cancel-warn-confirm');

    const addCfdiSrc = readView('src/views/AddCfdiView.tsx','VistaBoveda','DialogosDeComprobantes');
    expect(addCfdiSrc).toContain('businessSegmentId: opts.businessSegmentId');

    const addMutSrc = readVaultComponent('useAddCfdiMutations');
    expect(addMutSrc).toContain('businessSegmentId: params.businessSegmentId');

    const colsSrc = readVaultComponent('useCfdiColumns');
    expect(colsSrc).toContain('Cancelación en proceso');
    expect(colsSrc).toContain('/en proceso/i');

    const facturaTabSrc = readVaultComponent('CfdiFacturaTab');
    expect(facturaTabSrc).toContain('Cancelación en proceso');
    expect(facturaTabSrc).toContain('/en proceso/i');

    const polMutSrc = readPolizaComponent('src/views/polizas/usePolizasMutations.ts');
    expect(polMutSrc).toContain('apiClient.closeYearPoliza(activeCompanyId, currentYear)');
    expect(POLIZA_INVALIDATION_SCOPES).toContain('polizas');
    expect(POLIZA_INVALIDATION_SCOPES).toContain('fixed-assets');

    const erSrc = readFileSync('src/views/reportes/EstadoResultadosTab.tsx', 'utf8');
    expect(erSrc).toContain("setSelectedSegmentId('')");
    expect(erSrc).toContain('[company.id]');

    const impSrc = readFileSync('src/views/polizas/PolizaImportModal.tsx', 'utf8');
    expect(impSrc).toContain('POLIZA_INVALIDATION_SCOPES');

    const invSrc = readFileSync('src/views/fiscal-bancos/useInventarioCosto.ts', 'utf8');
    expect(invSrc).toContain('POLIZA_INVALIDATION_SCOPES');
  });

  test('Todos los archivos src/ modificados cumplen <= 350 líneas y 0 : any', () => {
    const ownedSrcFiles = [
      'src/hooks/useSubmitLock.ts',
      'src/lib/services/cfdi-reversal.service.ts',
      'src/views/AddCfdiView.tsx',
      'src/views/cfdi/useAddCfdiMutations.ts',
      'src/views/cfdi/useAddCfdiManager.ts',
      'src/views/cfdi/CfdiContabilizarModal.tsx',
      'src/views/cfdi/useCfdiColumns.tsx',
      'src/views/cfdi/preview/CfdiFacturaTab.tsx',
      'src/views/polizas/PolizaEditorModal.tsx',
      'src/views/polizas/PolizaImportModal.tsx',
      'src/views/polizas/usePolizasMutations.ts',
      'src/views/fiscal-bancos/ActivosFijosBajaModal.tsx',
      'src/views/fiscal-bancos/BankLinePolizaModal.tsx',
      'src/views/fiscal-bancos/BankPdfImportModal.tsx',
      'src/views/fiscal-bancos/useBancosTabState.ts',
      'src/views/fiscal-bancos/PapelDia17Tab.tsx',
      'src/views/fiscal-bancos/ActivosFijosTab.tsx',
      'src/views/fiscal-bancos/NominaImssTab.tsx',
      'src/views/fiscal-bancos/useInventarioCosto.ts',
      'src/views/reportes/DeclaracionAnualLossesCard.tsx',
      'src/views/reportes/DeclaracionAnualInputsCard.tsx',
      'src/views/reportes/EstadoResultadosTab.tsx'
    ];
    for (const file of ownedSrcFiles) {
      const content = readFileSync(file, 'utf8');
      const lineCount = content.split(/\r?\n/).length;
      expect(lineCount).toBeLessThanOrEqual(350);
      expect(/:\s*any\b/.test(content)).toBe(false);
    }
  });
});
