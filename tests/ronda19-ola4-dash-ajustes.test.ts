import { readView } from './vistas-codigo';
import { readAjustesComponent } from './ajustes-codigo';
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(path, 'utf8');

const OWNED_SRC_FILES = [
  'src/views/dashboard/DashboardTrendSection.tsx',
  'src/views/dashboard/DashboardTieoutCard.tsx',
  'src/views/AjustesView.tsx',
  'src/views/ajustes/useAjustesFiscalParams.ts',
  'src/views/ajustes/AjustesEfirmaTab.tsx',
  'src/views/ajustes/AccountingRulesCard.tsx',
  'src/views/ajustes/AjustesBitacoraCard.tsx',
  'src/views/ajustes/DespachoMonitorTable.tsx',
  'src/views/ajustes/DespachoMonitorMobileList.tsx'
];

describe('Ronda 19 Ola 4: Dashboard & Ajustes UX', () => {
  test('all owned src/ files stay <= 350 lines and contain 0 `: any` annotations', () => {
    for (const file of OWNED_SRC_FILES) {
      const content = read(file);
      const lineCount = content.split(/\r?\n/).length;
      expect(lineCount).toBeLessThanOrEqual(350);
      expect(content).not.toMatch(/:\s*any\b/);
    }
  });

  test('[UI-M02 & UI-B03] DashboardTrendSection uses min-w-[420px] and DashboardTieoutCard gates aria-controls on expanded', () => {
    const trend = readView('src/views/dashboard/DashboardTrendSection.tsx', 'TendenciaDelEjercicio', 'GraficaMensual');
    const tieout = readView('src/views/dashboard/DashboardTieoutCard.tsx', 'CruceContable');

    expect(trend).toContain('min-w-[420px]');
    expect(trend).not.toContain('min-w-[270px]');
    expect(tieout).toContain("aria-controls={expanded ? 'dashboard-tieout-detail' : undefined}");
  });

  test('[UI-A12 & UI-A03] AjustesView passes fiscal context, guards tab switch with InlineConfirm, and useAjustesFiscalParams blocks overwrite on error', () => {
    const view = readView('src/views/AjustesView.tsx', 'ConfiguracionDespacho', 'OpcionesDeEmpresa');
    const hook = read('src/views/ajustes/useAjustesFiscalParams.ts');

    expect(view).toContain('regimenFiscal={activeCompany.regimenFiscal}');
    expect(view).toContain('rfc={activeCompany.rfc}');
    expect(view).toContain('ptuPagada={s.ptuPagada}');
    expect(view).toContain('setPtuPagada={s.setPtuPagada}');
    expect(view).toContain('InlineConfirm');
    expect(view).not.toContain('window.confirm');
    expect(view).toContain('s.isCompanyDirty');
    expect(view).toContain('s.isFiscalDirty');
    expect(view).toContain('s.isErrorFiscalWp');
    expect(view).toContain('s.refetchFiscalWp()');

    expect(hook).toContain('isError: isErrorFiscalWp');
    expect(hook).toContain('isErrorFiscalWp');
    expect(hook).toContain('refetchFiscalWp');
    expect(hook).toContain('if (isErrorFiscalWp)');
  });

  test('[UI-A05] AjustesEfirmaTab uses sr-only instead of visually-hidden', () => {
    const efirma = readAjustesComponent('src/views/ajustes/AjustesEfirmaTab.tsx');
    expect(efirma).toContain('className="sr-only"');
    expect(efirma).not.toContain('visually-hidden');
  });

  test('[UI-M07] AccountingRulesCard adds inline validation and onWheel blur on number inputs', () => {
    const rules = readAjustesComponent('src/views/ajustes/AccountingRulesCard.tsx');

    expect(rules).toContain('rfcTrimmed.length !== 12 && rfcTrimmed.length !== 13');
    expect(rules).toContain('!/^\\d{8}$/.test(claveTrimmed)');
    expect(rules).toContain('deductiblePct < 0 || deductiblePct > 100');
    expect(rules).toContain('priority < 1');
    expect(rules).toContain('error={rfcError}');
    expect(rules).toContain('error={claveError}');
    expect(rules).toContain('error={deductibleError}');
    expect(rules).toContain('error={priorityError}');
    expect(rules).toContain('onWheel={(e) => e.currentTarget.blur()}');
  });

  test('[UI-M05] AjustesBitacoraCard formats nested objects cleanly without JSON.stringify', () => {
    const bitacora = readAjustesComponent('src/views/ajustes/AjustesBitacoraCard.tsx');
    expect(bitacora).toContain('formatMetadataValue');
    expect(bitacora).not.toContain('JSON.stringify');
  });

  test('[UI-M02] DespachoMonitorTable uses text-slate-600 text-[11px] with truncate/title and DespachoMonitorMobileList shows full Dia 17 total', () => {
    const table = read('src/views/ajustes/DespachoMonitorTable.tsx');
    const mobile = read('src/views/ajustes/DespachoMonitorMobileList.tsx');

    expect(table).toContain('text-slate-600 text-[11px]');
    expect(table).toContain('truncate');
    expect(table).toContain('title=');
    expect(table).not.toContain('text-[10px]');
    expect(table).not.toContain('text-slate-500');

    expect(mobile).toContain('const retenciones = (row.isrRetenidoPorPagar ?? 0) + (row.ivaRetenidoPorPagar ?? 0);');
    expect(mobile).toContain('const dia17Total = row.isrNetoAPagar + row.ivaNetoAPagar + retenciones;');
    expect(mobile).toContain('formatCurrency(dia17Total)');
  });
});
