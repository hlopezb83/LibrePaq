import { readAjustesComponent } from './ajustes-codigo';
import { readPolizaComponent } from './polizas-codigo';
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { QueryClient } from '@tanstack/react-query';
import { queryKeys } from '../src/lib/query-keys';
import {
  invalidatePolizaRelatedQueries,
  POLIZA_INVALIDATION_SCOPES
} from '../src/lib/poliza-invalidation-scopes';

const ROOT = process.cwd();
const readSrc = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

describe('Ola 2 Paso 2.3: queryKeys, invalidation scopes y Cloud 69-B reactivo', () => {
  test('1. queryKeys construye tuplas tipadas y periodLocksRoot invalida tanto periodLock como periodLocksByYear sin tocar otras empresas', async () => {
    expect(queryKeys.accounts('c1', 2026, 10)).toEqual(['accounts', 'c1', 2026, 10]);
    expect(queryKeys.polizas('c1', 2026, 'ALL')).toEqual(['polizas', 'c1', 2026, 'ALL']);
    expect(queryKeys.cfdis('c1')).toEqual(['cfdis', 'c1']);
    expect(queryKeys.cfdis('c1', 2026, 10)).toEqual(['cfdis', 'c1', 2026, 10]);
    expect(queryKeys.bankReconciliation('c1', 'bank_1', 2026, 10)).toEqual([
      'bank-reconciliation',
      'c1',
      'bank_1',
      2026,
      10
    ]);
    expect(queryKeys.fiscalWorkpaper('c1', 2026, 10)).toEqual(['fiscal-workpaper', 'c1', 2026, 10]);
    expect(queryKeys.cloud69bCheck('c1', 'AAA010101AAA')).toEqual([
      'cloud-69b-check',
      'c1',
      'AAA010101AAA'
    ]);

    const qc = new QueryClient();
    qc.setQueryData(queryKeys.periodLock('c1', 2026, 10), { isLocked: true });
    qc.setQueryData(queryKeys.periodLocksByYear('c1', 2026), [{ ejercicio: 2026, periodo: 10, isLocked: true }]);
    qc.setQueryData(queryKeys.periodLock('c2', 2026, 10), { isLocked: false });
    qc.setQueryData(queryKeys.periodLocksByYear('c2', 2026), []);

    await qc.invalidateQueries({ queryKey: queryKeys.periodLocksRoot('c1') });

    expect(qc.getQueryState(queryKeys.periodLock('c1', 2026, 10))?.isInvalidated).toBe(true);
    expect(qc.getQueryState(queryKeys.periodLocksByYear('c1', 2026))?.isInvalidated).toBe(true);
    expect(qc.getQueryState(queryKeys.periodLock('c2', 2026, 10))?.isInvalidated).toBe(false);
    expect(qc.getQueryState(queryKeys.periodLocksByYear('c2', 2026))?.isInvalidated).toBe(false);
  });

  test('2. invalidatePolizaRelatedQueries invalida fiscal-workpaper y scopes canónicos acotados a companyId', () => {
    expect(POLIZA_INVALIDATION_SCOPES).toContain('fiscal-workpaper');
    expect(POLIZA_INVALIDATION_SCOPES).toContain('auxiliares-diario');
    expect(POLIZA_INVALIDATION_SCOPES).toContain('reports-by-segment');
    expect(POLIZA_INVALIDATION_SCOPES).toContain('catalog-replace-eligibility');

    const qc = new QueryClient();
    qc.setQueryData(queryKeys.fiscalWorkpaper('c1', 2026, 10), { ok: true });
    qc.setQueryData(queryKeys.polizas('c1', 2026, 10), []);
    qc.setQueryData(queryKeys.cfdis('c1', 2026, 10), []);
    qc.setQueryData(queryKeys.fiscalWorkpaper('c2', 2026, 10), { ok: true });

    invalidatePolizaRelatedQueries(qc, '');
    expect(qc.getQueryState(queryKeys.fiscalWorkpaper('c1', 2026, 10))?.isInvalidated).toBe(false);

    invalidatePolizaRelatedQueries(qc, 'c1');
    expect(qc.getQueryState(queryKeys.fiscalWorkpaper('c1', 2026, 10))?.isInvalidated).toBe(true);
    expect(qc.getQueryState(queryKeys.polizas('c1', 2026, 10))?.isInvalidated).toBe(true);
    expect(qc.getQueryState(queryKeys.cfdis('c1', 2026, 10))?.isInvalidated).toBe(true);
    expect(qc.getQueryState(queryKeys.fiscalWorkpaper('c2', 2026, 10))?.isInvalidated).toBe(false);
  });

  test('3. useDashboardDerivedAndMutations y mutaciones de pólizas/CFDI/catálogo usan invalidatePolizaRelatedQueries con companyId', () => {
    const dashSrc = readSrc('src/views/dashboard/useDashboardDerivedAndMutations.ts');
    expect(dashSrc).toContain('invalidatePolizaRelatedQueries(queryClient, targetCompanyId)');
    expect(dashSrc).toContain('invalidatePolizaRelatedQueries(queryClient, companyId)');
    expect(dashSrc).not.toContain("['cfdis', 'polizas', 'accounts', 'account-ledger', 'reports', 'dashboard']");

    const addCfdiSrc = readSrc('src/views/cfdi/useAddCfdiMutations.ts');
    expect(addCfdiSrc).toContain('invalidatePolizaRelatedQueries');
    expect(addCfdiSrc).not.toContain('POLIZA_SCOPES');
    expect(addCfdiSrc).not.toContain('BatchAutoPolizaFn');
    expect(addCfdiSrc).not.toContain('SatBatchApiClient');

    const polMutSrc = readPolizaComponent('src/views/polizas/usePolizasMutations.ts');
    expect(polMutSrc).toContain('invalidatePolizaRelatedQueries');
    expect(polMutSrc).toContain('apiClient.closeYearPoliza(activeCompanyId, currentYear)');
    expect(polMutSrc).toContain('apiClient.createPolizaTemplate');
    expect(polMutSrc).not.toContain('templates-segments.client');
    expect(polMutSrc).not.toContain('closeYearFn');

    for (const file of [
      'src/views/fiscal-bancos/NominaImssTab.tsx',
      'src/views/polizas/AsambleaTraspasoModal.tsx',
      'src/views/catalogo/useCatalogoManager.ts',
      'src/views/catalogo/useBorradorCuenta.ts',
      'src/views/catalogo/useReclasificarMovimientos.ts'
    ]) {
      expect(readSrc(file)).toContain('invalidatePolizaRelatedQueries(');
    }
  });

  test('4. Shell, candados anuales, AccountingRulesCard y AuxiliaresDiarioTab eliminan fan-outs y claves desalineadas', () => {
    const shellSrc = readSrc('src/components/shell/useAppShellData.ts');
    expect(shellSrc).toContain('queryKeys.periodLocksRoot(activeCompanyId)');
    expect(shellSrc).toContain("apiClient.getWorkspaceCount(activeCompanyId, 'pending', effectiveYear, effectivePeriod)");
    expect(shellSrc).toContain("apiClient.getWorkspaceCount(activeCompanyId, 'bank', effectiveYear, effectivePeriod, primaryBankAccountId)");
    expect(shellSrc).not.toContain('apiClient.getCfdis(');
    expect(shellSrc).not.toContain('_102-01-001');

    const ajustesSrc = readAjustesComponent('src/views/ajustes/useAjustesState.ts');
    expect(ajustesSrc).toContain('queryKeys.periodLocksRoot(');
    expect(ajustesSrc).toContain('queryKeys.periodLock(');

    const rulesSrc = readAjustesComponent('src/views/ajustes/AccountingRulesCard.tsx');
    expect(rulesSrc).toContain('queryKeys.accounts(companyId, rulesYear, rulesPeriod)');
    expect(rulesSrc).not.toContain("queryKey: ['accounts', companyId]");

    const auxSrc = readSrc('src/views/reportes/AuxiliaresDiarioTab.tsx');
    expect(auxSrc).toContain("queryKeys.polizas(company.id, ejercicio, 'ALL')");
    expect(auxSrc).toContain('queryKeys.reports(company.id, ejercicio, effectiveFrom)');
    expect(auxSrc).not.toContain('for (let p = effectiveFrom; p <= effectiveTo; p += 1)');

    for (const file of [
      'src/views/polizas/usePolizasDataQueries.ts',
      'src/views/catalogo/ReclassifyAccountModal.tsx',
      'src/hooks/usePolizaImportPeriodLocks.ts'
    ]) {
      const src = readSrc(file);
      expect(src).toContain('apiClient.getPeriodLocksByYear(');
      expect(src).toContain('queryKeys.periodLocksByYear(');
      expect(src).not.toContain('Array.from({ length: 13 }');
    }
  });

  test('5. Verificaciones Cloud 69-B usan useQuery reactivo con queryKeys.cloud69bCheck y apiClient.checkRfcsAgainstCloud69B', () => {
    for (const file of [
      'src/views/cfdi/useCfdiSelection.ts',
      'src/views/fiscal-bancos/DiotDeclaracionTab.tsx',
      'src/views/fiscal-bancos/PadronProveedoresTab.tsx'
    ]) {
      const src = readSrc(file);
      expect(src).toContain('useQuery');
      expect(src).toContain('queryKeys.cloud69bCheck(');
      expect(src).toContain('apiClient.checkRfcsAgainstCloud69B(');
      expect(src).not.toContain('sat-69b.client');
      expect(src).not.toContain('cloud-session.client');
      expect(src).not.toContain('checkedCloudKeyRef');
      expect(src).not.toContain('checked69BKeyRef');
      expect(src).not.toContain('cloudSyncTick');
    }
  });

  test('6. Todos los archivos src/ propios cumplen <= 350 líneas y cero : any', () => {
    const ownedSrcFiles = [
      'src/lib/query-keys.ts',
      'src/lib/poliza-invalidation-scopes.ts',
      'src/components/shell/useAppShellData.ts',
      'src/views/polizas/usePolizasDataQueries.ts',
      'src/views/catalogo/ReclassifyAccountModal.tsx',
      'src/hooks/usePolizaImportPeriodLocks.ts',
      'src/views/ajustes/useAjustesState.ts',
      'src/views/ajustes/AccountingRulesCard.tsx',
      'src/views/reportes/AuxiliaresDiarioTab.tsx',
      'src/views/cfdi/useAddCfdiMutations.ts',
      'src/views/polizas/usePolizasMutations.ts',
      'src/views/dashboard/useDashboardDerivedAndMutations.ts',
      'src/views/fiscal-bancos/NominaImssTab.tsx',
      'src/views/polizas/AsambleaTraspasoModal.tsx',
      'src/views/catalogo/useCatalogoManager.ts',
      'src/views/cfdi/useCfdiSelection.ts',
      'src/views/fiscal-bancos/DiotDeclaracionTab.tsx',
      'src/views/fiscal-bancos/PadronProveedoresTab.tsx'
    ];
    for (const rel of ownedSrcFiles) {
      const content = readSrc(rel);
      const lines = content.replace(/\r?\n$/, '').split(/\r?\n/).length;
      expect(lines).toBeLessThanOrEqual(350);
      expect(/:\s*any\b/.test(content)).toBe(false);
    }
  });
});
