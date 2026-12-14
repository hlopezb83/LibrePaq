import { readView } from './vistas-codigo';
import { readReportComponent } from './reportes-codigo';
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(path, 'utf8');

const OWNED_SRC_FILES = [
  'src/views/ReportesView.tsx',
  'src/views/reportes/useReportesManager.ts',
  'src/views/reportes/EstadoResultadosTab.tsx',
  'src/views/reportes/BalanzaTab.tsx',
  'src/views/reportes/BalanzaToolbar.tsx',
  'src/views/reportes/useBalanzaColumns.tsx',
  'src/views/reportes/Anexo24Tab.tsx',
  'src/views/reportes/Anexo24OptionsBar.tsx',
  'src/views/reportes/DeclaracionAnualTab.tsx',
  'src/views/reportes/DeclaracionAnualInputsCard.tsx',
  'src/views/reportes/DeclaracionAnualLossesCard.tsx',
  'src/views/reportes/declaracionAnualExcelExport.ts',
  'src/views/reportes/FlujosCapitalTab.tsx',
  'src/views/reportes/deliverables/ExecutiveDeliverablePackageModal.tsx',
  'src/views/reportes/deliverables/DeliverableCoverAndRatiosDoc.tsx',
  'src/views/reportes/deliverables/useDeliverableBranding.ts',
  'src/views/reportes/deliverables/DeliverableConfigTab.tsx'
];

describe('Ronda 19 Ola 4: Reportes & Entregables Dossier UX', () => {
  test('all owned src/ files stay <= 350 lines and contain 0 `: any` annotations', () => {
    for (const file of OWNED_SRC_FILES) {
      const content = read(file);
      const lineCount = content.split(/\r?\n/).length;
      expect(lineCount).toBeLessThanOrEqual(350);
      expect(content).not.toMatch(/:\s*any\b/);
    }
  });

  test('[UI-C11] ReportesView passes companyId to Anexo24Tab and modal passes trialBalance to DeliverableBancosCxcDoc', () => {
    const view = readView('src/views/ReportesView.tsx', 'EstadoDeReportes', 'InformesContables');
    const modal = readReportComponent('src/views/reportes/deliverables/ExecutiveDeliverablePackageModal.tsx');

    expect(view).toContain('<Anexo24Tab');
    expect(view).toContain('companyId={data.company.id}');
    expect(modal).toContain('<DeliverableBancosCxcDoc');
    expect(modal).toContain('trialBalance={d.reportsData?.trialBalance}');
  });

  test('[UI-A03] DeclaracionAnualTab mounts conditionally on ANUAL tab; branding handles errors, dirty state, flushPendingSave, and logo reset/onerror', () => {
    const view = readView('src/views/ReportesView.tsx', 'EstadoDeReportes', 'InformesContables');
    const branding = readReportComponent('src/views/reportes/deliverables/useDeliverableBranding.ts');
    const configTab = readReportComponent('src/views/reportes/deliverables/DeliverableConfigTab.tsx');
    const modal = readReportComponent('src/views/reportes/deliverables/ExecutiveDeliverablePackageModal.tsx');

    expect(view).toContain("activeTab === 'ANUAL' && (");
    expect(view).toContain('<DeclaracionAnualTab');

    expect(branding).toContain('toast.error');
    expect(branding).toContain('if (savedToCloud) isUserDirtyRef.current = false');
    expect(branding).toContain('if (savedToCloud) {');
    expect(branding).toContain('const flushPendingSave =');
    expect(branding).toContain('flushPendingSave,');

    expect(modal).toContain('d.flushPendingSave?.()');
    expect(configTab).toContain("input.value = ''");
    expect(configTab).toContain('reader.onerror =');
  });

  test('[UI-A02] EstadoResultadosTab uses getMomVarianceColorClass with inverse for DEUDORA/expenses/ISR and neutral for zero prev', () => {
    const erTab = readReportComponent('src/views/reportes/EstadoResultadosTab.tsx');
    expect(erTab).toContain('getMomVarianceColorClass');
    expect(erTab).toContain("Math.abs(prevMesVal) < 0.01 ? 'text-slate-600'");
    expect(erTab).toContain("expected === 'DEUDORA'");
    expect(erTab).toContain("renderSubtotal('Total de Gastos de Operación', p?.totalGastos ?? 0, pm?.totalGastos ?? 0, er.totalGastos, false, true)");
    expect(erTab).toContain("renderSubtotal('Total ISR del Ejercicio', pIsr, pmIsr, totalIsr, false, true)");
  });

  test('[UI-A07 & UI-A13] XLSX exports use try/catch/finally + loading + toast.error and header CSV passes active context', () => {
    const balanzaTab = readReportComponent('src/views/reportes/BalanzaTab.tsx');
    const balanzaToolbar = read('src/views/reportes/BalanzaToolbar.tsx');
    const anualTab = readReportComponent('src/views/reportes/DeclaracionAnualTab.tsx');
    const manager = readReportComponent('src/views/reportes/useReportesManager.ts');

    expect(balanzaTab).toContain('setIsExporting(true)');
    expect(balanzaTab).toContain('toast.error');
    expect(balanzaTab).toContain('finally');
    expect(balanzaTab).toContain('isExporting={isExporting}');
    expect(balanzaToolbar).toContain('loading={isExporting}');

    expect(anualTab).toContain('ensureQueryData');
    expect(anualTab).toContain("'annual-tax-losses'");
    expect(anualTab).toContain('loading={isExporting}');
    expect(anualTab).toContain('toast.error');
    expect(anualTab).toContain('finally');

    expect(manager).toContain('balanzaOptions: balanzaExportOptions');
    expect(manager).toContain('prevMonthIncomeStatement,');
    expect(manager).toContain('segmentLabel');
  });

  test('[UI-A12 & UI-M02 & UI-M04 & UI-M05 & UI-B01] Losses validation/states, truncation/chips, Anexo24 copy/labels, no-print, and Cover SVG/table', () => {
    const lossesCard = readReportComponent('src/views/reportes/DeclaracionAnualLossesCard.tsx');
    const columns = read('src/views/reportes/useBalanzaColumns.tsx');
    const balanzaTab = readReportComponent('src/views/reportes/BalanzaTab.tsx');
    const anexoTab = readReportComponent('src/views/reportes/Anexo24Tab.tsx');
    const anexoOpts = readReportComponent('src/views/reportes/Anexo24OptionsBar.tsx');
    const anualTab = readReportComponent('src/views/reportes/DeclaracionAnualTab.tsx');
    const inputsCard = readReportComponent('src/views/reportes/DeclaracionAnualInputsCard.tsx');
    const flujosTab = readReportComponent('src/views/reportes/FlujosCapitalTab.tsx');
    const coverDoc = readReportComponent('src/views/reportes/deliverables/DeliverableCoverAndRatiosDoc.tsx');

    expect(lossesCard).toContain('yr < 2000 || yr >= ejercicio');
    expect(lossesCard).toContain('orig <= 0');
    expect(lossesCard).toContain('rem > orig');
    expect(lossesCard).toContain('inputMode="numeric"');
    expect(lossesCard).toContain('isLoading');
    expect(lossesCard).toContain('isError');
    expect(lossesCard).toContain('Reintentar');
    expect(lossesCard).toContain('no-print');

    expect(columns).toContain('title={row.name}');
    expect(columns).toContain('truncate');
    expect(balanzaTab).toContain('CopyableChip');

    expect(anexoTab).toContain('Boolean(effectiveXml)');
    expect(anexoOpts).toContain('Fecha de Modificación de Balanza');
    expect(anexoOpts).toContain('Tipo de Solicitud SAT');

    expect(anualTab).toContain('no-print');
    expect(inputsCard).toContain('no-print');
    expect(flujosTab).toContain('no-print');

    expect(coverDoc).toContain('viewBox="0 0 620 96"');
    expect(coverDoc).toContain('textAnchor="end"');
    expect(coverDoc).toContain('print:table-cell');
    expect(coverDoc).toContain('<div className="visually-hidden">');
    expect(coverDoc).toContain('<table>');
  });
});
