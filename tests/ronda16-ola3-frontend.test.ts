import { readFiscalAction } from './fiscal-bancos-codigo';
import { afterEach, afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { DEFAULT_ACCOUNTING_SCOPES, apiClient } from '../src/lib/api-client';
import { guestDemoApi } from '../src/lib/sandbox/guest-demo-api';
import { isGuestDemoMode, setGuestDemoMode } from '../src/lib/sandbox/guest-demo-mode';
import { getGuestDemoState, resetGuestDemoState } from '../src/lib/sandbox/guest-demo-store';
import { isReadOnlyBlockedMethod } from '../src/lib/support-impersonation';
import { INPC_DEPENDENT_SCOPES } from '../src/views/fiscal-bancos/InpcCatalogModal';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

describe('Ronda 16 Ola 3 frontend — P1-24 / P2-14', () => {
  test('support-impersonation: métodos check* son lectura; mutaciones siguen bloqueadas', () => {
    expect(isReadOnlyBlockedMethod('checkCatalogReplaceEligibility')).toBe(false);
    expect(isReadOnlyBlockedMethod('getThirdParties')).toBe(false);
    expect(isReadOnlyBlockedMethod('deleteThirdParty')).toBe(true);
    expect(isReadOnlyBlockedMethod('retireFixedAsset')).toBe(true);
    expect(isReadOnlyBlockedMethod('upsertCustomInpcEntry')).toBe(true);
  });

  test('DEFAULT_ACCOUNTING_SCOPES incluye cachés de INPC y derivados', () => {
    for (const scope of ['custom-inpc', 'annual-tax-losses', 'reports-by-segment', 'cxc-cxp-bank-lines', 'catalog-replace-eligibility']) {
      expect(DEFAULT_ACCOUNTING_SCOPES as readonly string[]).toContain(scope);
    }
  });

  test('InpcCatalogModal invalida fixed-assets, fiscal-workpaper y annual-tax', () => {
    for (const scope of ['fixed-assets', 'fiscal-workpaper', 'annual-tax']) {
      expect(INPC_DEPENDENT_SCOPES as readonly string[]).toContain(scope);
    }
    const src = read('src/views/fiscal-bancos/InpcCatalogModal.tsx');
    expect(src).not.toContain('supabase-custom-inpc');
    expect(src).toContain('invalidateInpcDependents()');
  });

  test('hooks ya no llaman supabase/fetch directo: pasan por apiClient', () => {
    const padron = readFiscalAction('usePadronProveedores');
    const activos = readFiscalAction('useActivosFijos');
    for (const src of [padron, activos]) {
      expect(src).not.toContain('supabaseFiscalAndAssets');
      expect(src).not.toContain('supabase-custom-inpc');
      expect(src).not.toMatch(/\bfetch\(/);
    }
    expect(padron).toContain('apiClient.saveThirdParty');
    expect(padron).toContain('apiClient.deleteThirdParty');
    expect(activos).toContain('apiClient.retireFixedAsset');
    expect(activos).toContain('apiClient.listCustomInpcEntries');
  });

  test('useCatalogoReplaceGuard es fail-closed (carga/error)', () => {
    const src = read('src/hooks/useCatalogoReplaceGuard.ts');
    expect(src).toContain('isCheckingEligibility');
    expect(src).toContain('hasEligibilityError');
    expect(src).toContain('canReplaceBaseCatalog: !hasPolizas && !isBlockedByUncertainty');
  });

  describe('modo demo guest', () => {
    beforeEach(() => {
      resetGuestDemoState();
      setGuestDemoMode(true);
    });

    afterEach(() => {
      setGuestDemoMode(false);
      resetGuestDemoState();
    });

    // Los siguientes módulos deben probar el cliente configurado, incluso en otro orden.
    afterAll(() => {
      expect(isGuestDemoMode()).toBe(false);
    });

    test('guestDemoApi expone los métodos requeridos por los hooks', () => {
      for (const m of [
        'deleteThirdParty', 'updateFixedAsset', 'retireFixedAsset', 'generateDepreciationPoliza',
        'listCustomInpcEntries', 'upsertCustomInpcEntry', 'deleteCustomInpcEntry', 'checkCatalogReplaceEligibility'
      ]) {
        expect(typeof (guestDemoApi as Record<string, unknown>)[m]).toBe('function');
      }
    });

    test('apiClient en demo: padrón guarda/elimina y INPC manual hace round-trip', async () => {
      const companyId = getGuestDemoState().companies[0]!.id;
      const beforeCount = (await apiClient.getThirdParties(companyId)).length;
      const saved = await apiClient.saveThirdParty({
        companyId, rfc: 'xaxx010101000', nombre: 'Proveedor Demo', rol: 'PROVEEDOR',
        cuentaOperacionCode: '601-01-002', cuentaContrapartidaCode: '201-01-001',
        tipoTerceroDiot: '04', tipoOperacionDiot: '03', tasaIvaDefault: 16, estatus69B: 'LIMPIO'
      });
      expect((await apiClient.getThirdParties(companyId)).length).toBe(beforeCount + 1);
      expect((await apiClient.deleteThirdParty(companyId, saved.id)).deleted).toBe(true);
      expect((await apiClient.getThirdParties(companyId)).length).toBe(beforeCount);

      await apiClient.upsertCustomInpcEntry({ companyId, year: 2026, month: 3, inpcValue: 140.5 });
      expect((await apiClient.listCustomInpcEntries(companyId)).length).toBe(1);
      await apiClient.deleteCustomInpcEntry(companyId, 2026, 3);
      expect((await apiClient.listCustomInpcEntries(companyId)).length).toBe(0);
      await expect(apiClient.upsertCustomInpcEntry({ companyId, year: 2026, month: 3, inpcValue: -1 })).rejects.toThrow();
    });

    test('demo: activo fijo se actualiza y se da de baja sin póliza', async () => {
      const companyId = getGuestDemoState().companies[0]!.id;
      const assetsRes = await apiClient.createFixedAsset({
        companyId, codigo: 'AF-T1', nombre: 'Laptop', categoria: 'COMPUTO_30',
        fechaAdquisicion: '2025-01-15', montoOriginalInversion: 12000, tasaAnualPct: 30
      });
      const created = assetsRes.assets.find((a) => a.codigo === 'AF-T1')!;
      await apiClient.updateFixedAsset(created.id, { nombre: 'Laptop Pro' });
      expect(getGuestDemoState().fixedAssets.find((a) => a.id === created.id)?.nombre).toBe('Laptop Pro');
      const res = await apiClient.retireFixedAsset(created.id, { fechaBaja: '2026-02-01', precioVenta: 1000 });
      expect(res.poliza).toBeNull();
      expect(getGuestDemoState().fixedAssets.find((a) => a.id === created.id)?.estatus).toBe('BAJA');
    });
  });
});
