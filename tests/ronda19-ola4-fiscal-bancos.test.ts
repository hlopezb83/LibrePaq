import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(path, 'utf8');

const OWNED_SRC_FILES = [
  'src/views/DiotBancosView.tsx',
  'src/views/fiscal-bancos/ActivosFijosTab.tsx',
  'src/views/fiscal-bancos/ActivosFijosBajaModal.tsx',
  'src/views/fiscal-bancos/ActivosFijosForm.tsx',
  'src/views/fiscal-bancos/InpcCatalogModal.tsx',
  'src/views/fiscal-bancos/PapelDia17Tab.tsx',
  'src/views/fiscal-bancos/PapelDia17Cards.tsx',
  'src/views/fiscal-bancos/PapelDia17ParamsForm.tsx',
  'src/views/fiscal-bancos/usePapelDia17.ts',
  'src/views/fiscal-bancos/BankPdfImportModal.tsx',
  'src/views/fiscal-bancos/ConciliacionBancosTab.tsx',
  'src/views/fiscal-bancos/ConciliacionToolbar.tsx',
  'src/views/fiscal-bancos/BankStatementTable.tsx',
  'src/views/fiscal-bancos/AddBankStatementLineModal.tsx',
  'src/views/fiscal-bancos/BankLinePolizaModal.tsx',
  'src/views/fiscal-bancos/useConciliacionTabActions.ts',
  'src/views/fiscal-bancos/DiotDeclaracionTab.tsx',
  'src/views/fiscal-bancos/DiotSuppliersTable.tsx',
  'src/views/fiscal-bancos/DiotStatusBanners.tsx',
  'src/views/fiscal-bancos/PadronProveedoresForm.tsx',
  'src/views/fiscal-bancos/PadronProveedoresTable.tsx',
  'src/views/fiscal-bancos/CxcCxpTab.tsx',
  'src/views/fiscal-bancos/CxcCxpTable.tsx',
  'src/views/fiscal-bancos/NominaImssTab.tsx',
  'src/views/fiscal-bancos/NominaSuaIsnFormGrid.tsx',
  'src/views/fiscal-bancos/useNominaPayrollSettings.ts',
  'src/views/fiscal-bancos/InventarioCostoTab.tsx'
];

describe('Ronda 19 Ola 4: Fiscal y Bancos UX', () => {
  test('all owned src/ files stay <= 350 lines and contain 0 `: any` annotations', () => {
    for (const file of OWNED_SRC_FILES) {
      const content = read(file);
      const lineCount = content.split(/\r?\n/).length;
      expect(lineCount).toBeLessThanOrEqual(350);
      expect(content).not.toMatch(/:\s*any\b/);
    }
  });

  test('[UI-C03] ActivosFijosTab passes regimenFiscal, rfc, and assetRate to ActivosFijosForm', () => {
    const tab = read('src/views/fiscal-bancos/ActivosFijosTab.tsx');
    expect(tab).toContain('regimenFiscal={activeCompany?.regimenFiscal}');
    expect(tab).toContain('rfc={activeCompany?.rfc}');
    expect(tab).toContain('assetRate={fa.assetRate}');
  });

  test('[UI-C08 & UI-C09] PapelDia17 shows existing poliza StatusBadge, InlineConfirm Debe/Haber, useSubmitLock, and inline validation', () => {
    const tab = read('src/views/fiscal-bancos/PapelDia17Tab.tsx');
    const cards = [
      read('src/views/fiscal-bancos/PapelDia17Cards.tsx'),
      read('src/views/fiscal-bancos/PapelDia17UsdCard.tsx'),
      read('src/views/fiscal-bancos/ConfirmarDiferenciaUsd.tsx')
    ].join('\n');
    const form = [
      read('src/views/fiscal-bancos/PapelDia17ParamsForm.tsx'),
      read('src/views/fiscal-bancos/PapelDia17IsrFields.tsx')
    ].join('\n');
    const hook = read('src/views/fiscal-bancos/usePapelDia17.ts');

    expect(hook).toContain('isTaxProvisionPoliza');
    expect(hook).toContain('existingProvisionPoliza');
    expect(hook).toContain('existingExchangePoliza');
    expect(hook).toContain('coefError');
    expect(hook).toContain('tcUsdError');
    expect(hook).not.toContain('parseDraftNumber(draftParams.coefUtilidad, 1)');

    expect(tab).toContain('existingProvisionPoliza');
    expect(tab).toContain('InlineConfirm');
    expect(tab).toContain('Debe:');
    expect(tab).toContain('Haber:');

    expect(cards).toContain('existingExchangePoliza');
    expect(cards).toContain('useSubmitLock');
    expect(cards).toContain('InlineConfirm');
    expect(cards).toContain('Debe:');
    expect(cards).toContain('Haber:');

    expect(form).toContain('error={coefError}');
    expect(form).toContain('error={tcUsdError}');
    expect(form).toContain('text-right');
  });

  test('[UI-C10 & UI-A07 & UI-A14 & UI-B02] Bank import, Excel exports, sticky banner, empty CTA, and modal guards', () => {
    const pdfModal = read('src/views/fiscal-bancos/BankPdfImportModal.tsx');
    const toolbar = read('src/views/fiscal-bancos/ConciliacionToolbar.tsx');
    const reconTab = read('src/views/fiscal-bancos/ConciliacionBancosTab.tsx');
    const reconActions = read('src/views/fiscal-bancos/useConciliacionTabActions.ts');
    const stmtTable = [
      read('src/views/fiscal-bancos/BankStatementTable.tsx'),
      read('src/views/fiscal-bancos/BankStatementEmptyRow.tsx')
    ].join('\n');
    const addModal = read('src/views/fiscal-bancos/AddBankStatementLineModal.tsx');
    const polizaModal = read('src/views/fiscal-bancos/BankLinePolizaModal.tsx');
    const activosTab = read('src/views/fiscal-bancos/ActivosFijosTab.tsx');
    const cxcTab = read('src/views/fiscal-bancos/CxcCxpTab.tsx');

    expect(pdfModal).toContain('warningCount > 0');
    expect(pdfModal).toContain('busy={isImporting || isExtracting}');
    expect(pdfModal).toContain('if (isImporting || isExtracting) return;');

    expect(toolbar).toContain('toast.error');
    expect(toolbar).toContain("e.target.value = ''");
    expect(toolbar).toContain('loading={isExportingExcel}');

    expect(reconActions).toContain('isExportingExcel');
    expect(reconActions).toContain('toast.error');
    expect(activosTab).toContain('isExportingXlsx');
    expect(activosTab).toContain('toast.error');
    expect(cxcTab).toContain('isExportingXlsx');
    expect(cxcTab).toContain('toast.error');

    expect(reconTab).toContain('sticky bottom-3 z-20 shadow-md');
    expect(stmtTable).toContain('Importar PDF Bancario');

    expect(addModal).toContain('deferClose={true}');
    expect(addModal).toContain('.trim()');
    expect(addModal).toContain('isOutOfPeriod');
    expect(polizaModal).toContain('La suma de cargos y abonos debe cuadrar');
  });

  test('[UI-A14] InpcCatalogModal removes slice(0, 4) and ActivosFijosBajaModal adds min, deferClose, and cobro alert', () => {
    const inpc = read('src/views/fiscal-bancos/InpcCatalogModal.tsx');
    const baja = read('src/views/fiscal-bancos/ActivosFijosBajaModal.tsx');

    expect(inpc).not.toContain('.slice(0, 4)');
    expect(inpc).toContain('max-h-24 overflow-y-auto');

    expect(baja).toContain('min={asset.fechaAdquisicion}');
    expect(baja).toContain('deferClose={true}');
    expect(baja).toContain('cobroAccounts.length === 0');
  });

  test('[UI-A15 & UI-A14 & UI-M02 & UI-A03] DIOT, Padron, CxC/CxP, Nomina, Inventario, and DiotBancosView dirty tab guard', () => {
    const diotTab = read('src/views/fiscal-bancos/DiotDeclaracionTab.tsx');
    const diotBanners = read('src/views/fiscal-bancos/DiotStatusBanners.tsx');
    const diotTable = [
      read('src/views/fiscal-bancos/DiotSuppliersTable.tsx'),
      read('src/views/fiscal-bancos/DiotSupplierRows.tsx')
    ].join('\n');
    const padronTable = read('src/views/fiscal-bancos/PadronProveedoresTable.tsx');
    const padronForm = [
      read('src/views/fiscal-bancos/PadronProveedoresForm.tsx'),
      read('src/views/fiscal-bancos/PadronIdentificacion.tsx')
    ].join('\n');
    const cxcTable = read('src/views/fiscal-bancos/CxcCxpTable.tsx');
    const nominaGrid = read('src/views/fiscal-bancos/NominaSuaIsnFormGrid.tsx');
    const nominaHook = read('src/views/fiscal-bancos/useNominaPayrollSettings.ts');
    const nominaTab = read('src/views/fiscal-bancos/NominaImssTab.tsx');
    const invTab = read('src/views/fiscal-bancos/InventarioCostoTab.tsx');
    const view = read('src/views/DiotBancosView.tsx');

    expect(diotTab).toContain('pago definitivo (Art. 5-D LIVA)');
    expect(diotTab).not.toContain('pago provisional');
    expect(diotTab).toContain('summarizeDiotPaidBasesCents');
    const diotSummaryHelper = read('src/shared/engine/diot-summary.helper.ts');
    expect(diotSummaryHelper).toContain('actosPagados8');

    expect(diotBanners).toContain('advertencias más');

    expect(diotTable).toContain('CopyableChip');
    expect(diotTable).toContain('truncate');
    expect(padronTable).toContain('CopyableChip');
    expect(padronTable).toContain('truncate');
    expect(cxcTable).toContain('CopyableChip');
    expect(cxcTable).toContain('truncate');

    expect(padronForm).toContain('error={rfcError}');
    expect(padronForm).toContain('disabled={isReadOnly}');

    expect(nominaGrid).toContain('error={isnRateError}');
    expect(nominaHook).toContain('isIsnRateValid');
    expect(nominaTab).toContain('!isIsnRateValid');

    expect(invTab).toContain('useSubmitLock');
    expect(invTab).toContain('exceedsAvailable');

    expect(view).toContain('InlineConfirm');
    expect(view).toContain('isActiveTabDirty');
    expect(view).not.toContain('window.confirm');
  });
});
