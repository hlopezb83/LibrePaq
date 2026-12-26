import { readView } from './vistas-codigo';
import { readReportComponent } from './reportes-codigo';
import { readFiscalAction, readFiscalPanel } from './fiscal-bancos-codigo';
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseDecimalDraft, sanitizeDecimalInput } from '../src/lib/decimal-input';
import {
  normalizeDiotTipoOperacion,
  VALID_DIOT_OPERACIONES,
  type DiotTipoOperacion
} from '../src/shared/engine/diot-txt';
import {
  DEFAULT_FISCAL_SAVED_PARAMS,
  hasFiscalParamsUserEdits,
  isFiscalParamsDirty
} from '../src/views/ajustes/useAjustesFiscalParams';

const readSrc = (relPath: string) => readFileSync(resolve(process.cwd(), relPath), 'utf8');

describe('Ronda 23 — Ola 4: Fiscal/Bancos, Dashboard, Reportes, Dossier, Ajustes y SuperAdmin', () => {
  test('1. [UI-12] hasFiscalParamsUserEdits evita falso dirty al abrir empresa sin parámetros guardados mientras isFiscalParamsDirty permite guardar inicial', () => {
    const untouchedDefaultDraft = {
      coefUtilidad: String(DEFAULT_FISCAL_SAVED_PARAMS.coeficienteUtilidad),
      tcDof: String(DEFAULT_FISCAL_SAVED_PARAMS.tipoCambioDofCierre),
      perdidasAnt: String(DEFAULT_FISCAL_SAVED_PARAMS.perdidasFiscalesPendientes),
      pagosAnt: String(DEFAULT_FISCAL_SAVED_PARAMS.pagosProvisionalesAnteriores),
      saldoIvaAnt: String(DEFAULT_FISCAL_SAVED_PARAMS.saldoFavorIvaAnterior),
      ptuPagada: String(DEFAULT_FISCAL_SAVED_PARAMS.ptuPagadaEjercicio ?? 0)
    };

    expect(hasFiscalParamsUserEdits(untouchedDefaultDraft, null)).toBe(false);
    expect(hasFiscalParamsUserEdits(untouchedDefaultDraft, undefined)).toBe(false);
    expect(isFiscalParamsDirty(untouchedDefaultDraft, null)).toBe(true);
    expect(isFiscalParamsDirty(untouchedDefaultDraft, undefined)).toBe(true);

    const editedInitialDraft = { ...untouchedDefaultDraft, tcDof: '19.85' };
    expect(hasFiscalParamsUserEdits(editedInitialDraft, null)).toBe(true);
    expect(isFiscalParamsDirty(editedInitialDraft, null)).toBe(true);

    const saved = {
      coeficienteUtilidad: 0.21,
      tipoCambioDofCierre: 20.1,
      perdidasFiscalesPendientes: 5000,
      pagosProvisionalesAnteriores: 1200,
      saldoFavorIvaAnterior: 300,
      ptuPagadaEjercicio: 800
    };
    const matchingSavedDraft = {
      coefUtilidad: '0.21',
      tcDof: '20.1',
      perdidasAnt: '5000',
      pagosAnt: '1200',
      saldoIvaAnt: '300',
      ptuPagada: '800'
    };
    expect(hasFiscalParamsUserEdits(matchingSavedDraft, saved)).toBe(false);
    expect(isFiscalParamsDirty(matchingSavedDraft, saved)).toBe(false);
    expect(hasFiscalParamsUserEdits({ ...matchingSavedDraft, ptuPagada: '950' }, saved)).toBe(true);

    const hookSrc = readSrc('src/views/ajustes/useAjustesFiscalParams.ts');
    expect(hookSrc).toContain('hasFiscalParamsUserEdits');
    expect(hookSrc).toContain('canSaveFiscalParams');
  });

  test('2. [UI-03] Captura decimal intermedia "135." preserva el punto con sanitizeDecimalInput y parseDecimalDraft sin rebote', () => {
    expect(sanitizeDecimalInput('135.', 4)).toBe('135.');
    expect(parseDecimalDraft('135.', 4)).toBe(135);
    expect(sanitizeDecimalInput('135.42198', 4)).toBe('135.4219');
    expect(parseDecimalDraft('135.4219', 4)).toBe(135.4219);
    expect(sanitizeDecimalInput('$ 1,234.56', 2)).toBe('1234.56');
    expect(parseDecimalDraft('', 4)).toBe(0);

    const hookSrc = readFiscalAction('useActivosFijos');
    const formSrc = [
      readSrc('src/views/fiscal-bancos/ActivosFijosForm.tsx'),
      readSrc('src/views/fiscal-bancos/ActivosIdentificacion.tsx'),
      readSrc('src/views/fiscal-bancos/ActivosDepreciacion.tsx')
    ].join('\n');
    expect(hookSrc).toContain("useState<string>('30')");
    expect(hookSrc).toContain('parseDecimalDraft(assetInpcAdq, 4)');
    expect(formSrc).not.toContain('defaultValue:');
    expect(formSrc).toContain('sanitizeDecimalInput(e.target.value, 4)');
    expect(formSrc).toContain('text-right');
  });

  test('3. [UI-13] Normalización y clasificación DIOT conserva las 7 claves SAT (02, 03, 06, 07, 08, 85, 87)', () => {
    const expectedOps: DiotTipoOperacion[] = ['02', '03', '06', '07', '08', '85', '87'];
    for (const op of expectedOps) {
      expect(VALID_DIOT_OPERACIONES.has(op)).toBe(true);
    }

    expect(normalizeDiotTipoOperacion('02', '04')).toBe('02');
    expect(normalizeDiotTipoOperacion('03', '04')).toBe('03');
    expect(normalizeDiotTipoOperacion('06', '04')).toBe('06');
    expect(normalizeDiotTipoOperacion('07', '05')).toBe('07');
    expect(normalizeDiotTipoOperacion('08', '05')).toBe('08');
    expect(normalizeDiotTipoOperacion('85', '04')).toBe('85');
    expect(normalizeDiotTipoOperacion('87', '15')).toBe('87');
    expect(normalizeDiotTipoOperacion('99', '04')).toBe('85');

    const diotViewSrc = readView('src/views/DiotBancosView.tsx', 'VistaFiscal', 'BancosYDeclaracion');
    const padronFormSrc = readSrc('src/views/fiscal-bancos/PadronProveedoresForm.tsx');
    expect(diotViewSrc).toContain('VALID_DIOT_OPERACIONES.has(row.tipoOperacion as DiotTipoOperacion)');
    expect(diotViewSrc).toContain('onDirtyChange={setIsActiveTabDirty}');
    for (const op of expectedOps) {
      expect(padronFormSrc).toContain(`value="${op}"`);
    }
  });

  test('4. [UI-05/06/08] Toolbar XLSX sin Object.defineProperty, Inventario sin doble clic ni type=number, y Conciliación N:M accesible', () => {
    const toolbarSrc = readFiscalPanel('ConciliacionToolbar');
    const bancosStateSrc = readSrc('src/views/fiscal-bancos/useBancosCsvAndManualForm.ts');
    expect(toolbarSrc).not.toContain('Object.defineProperty');
    expect(toolbarSrc).toContain('isParsingXlsx');
    expect(bancosStateSrc).toContain('handleCsvFile');

    const invSrc = readFiscalPanel('InventarioCostoTab');
    expect(invSrc).toContain('disabled={isLocked || !polizaPlan || exceedsAvailable || confirmPoliza || Boolean(data.polizaId)}');
    expect(invSrc).not.toMatch(/type=["']number["']/);

    const concilSrc = readFiscalPanel('ConciliacionBancosTab');
    const stmtSrc = [
      readSrc('src/views/fiscal-bancos/BankStatementTable.tsx'),
      readSrc('src/views/fiscal-bancos/BankStatementEmptyRow.tsx'),
      readSrc('src/views/fiscal-bancos/BankStatementRows.tsx')
    ].join('\n');
    const bookSrc = [
      readSrc('src/views/fiscal-bancos/BankBookMovementsTable.tsx'),
      readSrc('src/views/fiscal-bancos/BankBookRows.tsx')
    ].join('\n');
    expect(concilSrc).toContain('lineIds: selectedLines.map((l) => l.id)');
    expect(stmtSrc).not.toContain('aria-selected=');
    expect(bookSrc).not.toContain('aria-selected=');
    expect(bookSrc).toContain('selectedBankDirection');
    expect(bookSrc).toContain('Marca las partidas que corresponden al movimiento del banco.');
    expect(concilSrc).toContain('Conciliar N:M');
  });

  test('5. [UI-17/18/20/22] SuperAdmin RBAC, IDs únicos, Dashboard P13 y aislamiento de errores en Dossier', () => {
    const alertsSrc = readView('src/views/admin/SuperAdminAlertsPanel.tsx', 'AlertasPlataforma', 'ListaAlertas');
    const saViewSrc = readView('src/views/SuperAdminView.tsx', 'AdminSecciones', 'AdminContenido');
    expect(saViewSrc).toContain('canManageAlerts={canManageBillingAndQuotas(m.platformRole)}');
    expect(alertsSrc).toContain('{canManage && (');

    const usersTabSrc = readView('src/views/admin/SuperAdminUsersTab.tsx', 'DirectorioUsuarios', 'TablaUsuarios');
    const usersMobileSrc = readSrc('src/views/admin/AdminUsersMobileList.tsx');
    const roleCtrlSrc = readSrc('src/views/admin/AdminUserRowActions.tsx');
    expect(usersTabSrc).toContain('idPrefix="desktop"');
    expect(usersMobileSrc).toContain('idPrefix="mobile"');
    expect(roleCtrlSrc).toContain('idPrefix');

    const trendSrc = readView('src/views/dashboard/DashboardTrendSection.tsx', 'TendenciaDelEjercicio', 'GraficaMensual');
    expect(trendSrc).toContain('currentPeriod === 13');

    const modalSrc = readReportComponent('src/views/reportes/deliverables/ExecutiveDeliverablePackageModal.tsx');
    const headerSrc = readSrc('src/views/reportes/deliverables/DeliverableModalHeader.tsx');
    const brandingSrc = readReportComponent('src/views/reportes/deliverables/useDeliverableBranding.ts');
    expect(modalSrc).toContain("d.activeTab === 'DIA17' && d.isErrorFiscal");
    expect(headerSrc).toContain('Boolean(isExporting)');
    expect(brandingSrc).toContain('clearTimeout(autoSaveTimerRef.current)');
  });
});
