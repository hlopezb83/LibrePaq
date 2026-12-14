import { readView } from './vistas-codigo';
import { readReportComponent } from './reportes-codigo';
import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { strFromU8, unzipSync } from 'fflate';
import { DeliverableBalanceDoc } from '../src/views/reportes/deliverables/DeliverableBalanceDoc';
import { DeliverableNifSummaryDoc } from '../src/views/reportes/deliverables/DeliverableNifSummaryDoc';
import { exportAllDeliverablesCsv } from '../src/views/reportes/deliverables/deliverableCsvExport';
import { AppShellTopHeader } from '../src/components/shell/AppShellTopHeader';
import { WorkspaceEmptyView } from '../src/components/workspace/WorkspaceEmptyView';
import { ToastProvider } from '../src/context/ToastContext';
import { buildBalanceGeneralSheetData } from '../src/lib/excel-deliverable-sheets';
import { sanitizeSentryString } from '../src/lib/sentry-sanitizer';
import { supabase } from '../src/lib/supabase';
import {
  DEFAULT_DELIVERABLE_CONFIG,
  loadDeliverableBranding,
  saveDeliverableBranding
} from '../src/lib/supabase/supabase-deliverables-branding';
import { db, initDatabase } from '../src/server/db';
import { dashboardRoutes } from '../src/server/routes/dashboard.routes';
import { computeExtendedFinancialStatements } from '../src/shared/engine/extended-statements.engine';
import type {
  AccountWithBalance,
  Company,
  DashboardSummary,
  FinancialStatementsResponse
} from '../src/shared/types';
import { CatalogoActionsCell } from '../src/views/catalogo/CatalogoActionsCell';
import { CatalogoHeaderBar } from '../src/views/catalogo/CatalogoHeaderBar';
import { SatSoapFielPanel } from '../src/views/cfdi/sat-soap/SatSoapFielPanel';
import { buildPolizasToolsMenuItems } from '../src/views/polizas/PolizasToolsMenuItems';
import { BalanceGeneralTab } from '../src/views/reportes/BalanceGeneralTab';
import {
  PARTNER_ALLOWED_REPORT_TABS,
  ReportesHeaderBar
} from '../src/views/reportes/ReportesHeaderBar';
import { exportActiveReportCsv } from '../src/views/reportes/reportesCsvExport';

const ROOT = resolve(import.meta.dir, '..');
const readRepo = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8');

const COMPANY: Company = {
  id: 'comp-r28-test',
  name: 'Industrial Regia S.A. de C.V.',
  rfc: 'IRE200101XY9',
  regimenFiscal: '601 - General de Ley Personas Morales',
  codigoPostal: '64000',
  maskFormat: 'XXX-XX-XXX',
  currentYear: 2026,
  currentPeriod: 10,
  createdAt: '2026-01-01T00:00:00Z',
  organizationId: 'org-r28-1'
};

function makeAcc(overrides: Partial<AccountWithBalance>): AccountWithBalance {
  return {
    id: 'acc-1',
    companyId: COMPANY.id,
    code: '101-01-001',
    name: 'Caja',
    parentCode: null,
    type: 'ACTIVO',
    nature: 'DEUDORA',
    level: 3,
    isAffectable: true,
    satGroupCode: '101.01',
    currency: 'MXN',
    initialBalance: 0,
    initialBalanceComputed: 0,
    periodCharges: 0,
    periodCredits: 0,
    finalBalance: 0,
    ...overrides
  };
}

describe('Ronda 28 Ola 4: CR-04, AL-15 (NIF/305/Notas/12M) y AL-16 (RBAC/Sanitizer/Filters)', () => {
  const spies: Array<{ mockRestore: () => void }> = [];

  afterEach(() => {
    while (spies.length > 0) spies.pop()?.mockRestore();
  });

  test('1. [CR-04] Partner portal filtra tabs de Reportes, fuerza fallback a ENTREGABLES y deshabilita sat-xml', () => {
    expect(Array.from(PARTNER_ALLOWED_REPORT_TABS).sort()).toEqual([
      'BALANCE',
      'ENTREGABLES',
      'FLUJOS_CAPITAL',
      'RESULTADOS'
    ]);

    const partnerHeaderHtml = renderToStaticMarkup(
      createElement(ReportesHeaderBar, {
        company: COMPANY,
        mesNombre: 'Octubre',
        ejercicio: 2026,
        periodo: 10,
        activeTab: 'ENTREGABLES',
        isReadOnlyClient: true,
        onTabChange: () => {},
        onOpenDeliverables: () => {},
        onExportCsv: () => {}
      })
    );
    expect(partnerHeaderHtml).toContain('id="report-tab-ENTREGABLES"');
    expect(partnerHeaderHtml).toContain('id="report-tab-RESULTADOS"');
    expect(partnerHeaderHtml).toContain('id="report-tab-BALANCE"');
    expect(partnerHeaderHtml).toContain('id="report-tab-FLUJOS_CAPITAL"');
    expect(partnerHeaderHtml).not.toContain('id="report-tab-BALANZA"');
    expect(partnerHeaderHtml).not.toContain('id="report-tab-AUXILIARES"');
    expect(partnerHeaderHtml).not.toContain('id="report-tab-ANUAL"');
    expect(partnerHeaderHtml).not.toContain('id="report-tab-ANEXO24"');

    const mgrSrc = readReportComponent('src/views/reportes/useReportesManager.ts');
    expect(mgrSrc).toContain("enabled: Boolean(activeCompanyId && activeTab === 'ANEXO24' && !isReadOnlyClient)");
    expect(mgrSrc).toContain('PARTNER_ALLOWED_REPORT_TABS');

    const viewSrc = readView('src/views/ReportesView.tsx', 'EstadoDeReportes', 'InformesContables');
    expect(viewSrc).toContain('PARTNER_ALLOWED_REPORT_TABS');
    expect(viewSrc).toContain('isReadOnlyClient={isReadOnlyClient}');
  });

  test('2. [AL-15a] NIF B-2 §44-46 parte de UAI, presenta ISR pagado con isReconciled exacto y desglose en DeliverableNifSummaryDoc', () => {
    const tb: AccountWithBalance[] = [
      makeAcc({ id: 'a-102', code: '102-01-001', name: 'Bancos', satGroupCode: '102.01', initialBalanceComputed: 100_000, finalBalance: 180_000 }),
      makeAcc({ id: 'a-156', code: '156-01-001', name: 'Equipo', satGroupCode: '156.01', initialBalanceComputed: 0, finalBalance: 0 }),
      makeAcc({ id: 'p-213', code: '213-01-002', name: 'ISR Provisional por Pagar', type: 'PASIVO', nature: 'ACREEDORA', satGroupCode: '213.03', initialBalanceComputed: 0, finalBalance: 10_000 }),
      makeAcc({ id: 'c-301', code: '301-01-001', name: 'Capital Social', type: 'CAPITAL', nature: 'ACREEDORA', satGroupCode: '301.01', initialBalanceComputed: 100_000, finalBalance: 100_000 }),
      makeAcc({ id: 'i-401', code: '401-01-001', name: 'Ventas', type: 'INGRESOS', nature: 'ACREEDORA', satGroupCode: '401.01', finalBalance: 150_000 }),
      makeAcc({ id: 'g-601', code: '601-01-001', name: 'Gastos', type: 'GASTOS', nature: 'DEUDORA', satGroupCode: '601.01', finalBalance: 50_000 }),
      makeAcc({ id: 'g-801', code: '801-01-001', name: 'Provisión ISR', type: 'GASTOS', nature: 'DEUDORA', satGroupCode: '611.01', finalBalance: 30_000 })
    ];

    const ext = computeExtendedFinancialStatements({
      company: COMPANY,
      ejercicio: 2026,
      periodo: 10,
      currentTrialBalance: tb
    });

    expect(ext.cashFlow.utilidadNeta).toBe(70_000);
    const uaiLine = ext.cashFlow.actividadesOperacion[0];
    expect(uaiLine?.code).toBe('UAI');
    expect(uaiLine?.amount).toBe(100_000);
    const taxPaidLine = ext.cashFlow.actividadesOperacion.find((l) => l.label === '(-) Impuestos a la utilidad pagados');
    expect(taxPaidLine).toBeDefined();
    expect(taxPaidLine?.amount).toBe(-20_000);
    expect(taxPaidLine?.satReference).toContain('30000.00');
    expect(ext.cashFlow.flujoNetoOperacion).toBe(80_000);
    expect(ext.cashFlow.variacionNetaEfectivo).toBe(80_000);
    expect(ext.cashFlow.diferenciaReconciliacion).toBe(0);
    expect(ext.cashFlow.isReconciled).toBe(true);

    const nifHtml = renderToStaticMarkup(
      createElement(DeliverableNifSummaryDoc, {
        company: COMPANY,
        year: 2026,
        period: 10,
        mesNombre: 'Octubre',
        firmName: 'Despacho Test',
        issuanceDate: '2026-10-31',
        extendedStatements: ext,
        auditorName: 'C.P. Test',
        auditorCedula: '123456',
        legalRepName: 'Rep Legal',
        legalRepTitle: 'Director'
      })
    );
    expect(nifHtml).toContain('Utilidad (o Pérdida) antes de Impuestos a la Utilidad (UAI)');
    expect(nifHtml).toContain('Provisión ISR del Periodo');
    expect(nifHtml).toContain('(-) Impuestos a la utilidad pagados');
    expect(nifHtml).toContain('Actividades de Inversión');
    expect(nifHtml).toContain('Actividades de Financiamiento');
  });

  test('3. [AL-15b] Evita colisión visual 305-01-001 cuando capitalGanado incluye saldo pendiente de Asamblea', async () => {
    const cap305Prior = makeAcc({
      id: 'c-305',
      code: '305-01-001',
      name: 'Resultado del Ejercicio',
      type: 'CAPITAL',
      nature: 'ACREEDORA',
      satGroupCode: '305.01',
      initialBalanceComputed: 30_000,
      finalBalance: 30_000
    });
    const cap301 = makeAcc({
      id: 'c-301',
      code: '301-01-001',
      name: 'Capital Social',
      type: 'CAPITAL',
      nature: 'ACREEDORA',
      satGroupCode: '301.01',
      finalBalance: 100_000
    });
    const act102 = makeAcc({
      id: 'a-102',
      code: '102-01-001',
      name: 'Bancos',
      satGroupCode: '102.01',
      finalBalance: 180_000
    });
    const reports: FinancialStatementsResponse = {
      company: COMPANY,
      ejercicio: 2026,
      periodo: 10,
      trialBalance: [act102, cap301, cap305Prior],
      totals: { initialDeudor: 0, initialAcreedor: 0, totalCargos: 0, totalAbonos: 0, finalDeudor: 180_000, finalAcreedor: 180_000 },
      incomeStatement: {
        ingresos: [], costos: [], gastos: [], totalIngresos: 50_000, totalCostos: 0, utilidadBruta: 50_000, totalGastos: 0, utilidadNeta: 50_000
      },
      balanceSheet: {
        activos: [act102],
        totalActivo: 180_000,
        pasivos: [],
        totalPasivo: 0,
        capital: [cap301, cap305Prior],
        totalCapitalBase: 130_000,
        utilidadEjercicio: 50_000,
        totalPasivoMasCapital: 180_000,
        isBalanced: true,
        nifB6: {
          activoCirculante: [act102],
          totalActivoCirculante: 180_000,
          activoNoCirculante: [],
          totalActivoNoCirculante: 0,
          pasivoCortoPlazo: [],
          totalPasivoCortoPlazo: 0,
          pasivoLargoPlazo: [],
          totalPasivoLargoPlazo: 0,
          capitalContribuido: [cap301],
          totalCapitalContribuido: 100_000,
          capitalGanado: [cap305Prior],
          totalCapitalGanado: 80_000
        }
      }
    };

    const qc = new QueryClient();
    const bgTabHtml = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(BalanceGeneralTab, {
          company: COMPANY,
          ejercicio: 2026,
          periodo: 10,
          mesNombre: 'Octubre',
          balanceSheet: reports.balanceSheet,
          onSelectAccount: () => {}
        })
      )
    );
    expect(bgTabHtml).toContain('Pendiente traspaso de Asamblea — ejercicio anterior');
    expect(bgTabHtml).toContain('Resultado (Utilidad) del Ejercicio en Curso (NIF B-3)');

    const docHtml = renderToStaticMarkup(
      createElement(DeliverableBalanceDoc, {
        company: COMPANY,
        year: 2026,
        period: 10,
        mesNombre: 'Octubre',
        firmName: 'Despacho Test',
        issuanceDate: '2026-10-31',
        balanceSheet: reports.balanceSheet,
        auditorName: 'C.P. Test',
        auditorCedula: '123456',
        legalRepName: 'Rep Legal',
        legalRepTitle: 'Director'
      })
    );
    expect(docHtml).toContain('Pendiente traspaso de Asamblea — ejercicio anterior');
    expect(docHtml).toContain('NIF B-3 — Utilidad del Ejercicio en Curso:');

    const bgSheet = buildBalanceGeneralSheetData(reports, COMPANY, 2026, 10, 'Octubre', false);
    const flatCells = bgSheet.flat().map((c) => (typeof c === 'object' && c !== null && 'value' in c ? String(c.value ?? '') : String(c ?? '')));
    expect(flatCells.filter((v) => v === '305-01-001')).toHaveLength(1);
    expect(flatCells.some((v) => v.includes('Pendiente traspaso de Asamblea'))).toBe(true);
    expect(flatCells.some((v) => v === 'NIF B-3')).toBe(true);

    let capturedZip: Blob | null = null;
    const capturedBlobs: Blob[] = [];
    const origUrl = Object.getOwnPropertyDescriptor(globalThis, 'URL');
    const origDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
    let capturedCsvName = '';
    Object.defineProperty(globalThis, 'URL', {
      value: {
        createObjectURL: (b: Blob) => {
          capturedBlobs.push(b);
          if (!capturedZip) capturedZip = b;
          return 'blob:mock';
        },
        revokeObjectURL: () => {}
      },
      configurable: true
    });
    Object.defineProperty(globalThis, 'document', {
      value: { createElement: () => ({ href: '', download: '', setAttribute: () => {}, click: function () { capturedCsvName = this.download; } }) },
      configurable: true
    });
    let activeCsvText = '';
    try {
      exportAllDeliverablesCsv({
        reportsData: reports,
        fiscalData: null,
        company: COMPANY,
        year: 2026,
        period: 10,
        formatVerticalPct: () => '0.0%',
        includeBalanza: false,
        includeResultados: false,
        includeBalance: true,
        includeDia17: false,
        includeNifAging: false
      });
      exportActiveReportCsv({ activeTab: 'BALANCE', data: reports });
      expect(capturedCsvName).toContain('Balance_General');
      activeCsvText = await (capturedBlobs[1] as Blob).text();
    } finally {
      if (origUrl) Object.defineProperty(globalThis, 'URL', origUrl);
      else Reflect.deleteProperty(globalThis, 'URL');
      if (origDoc) Object.defineProperty(globalThis, 'document', origDoc);
      else Reflect.deleteProperty(globalThis, 'document');
    }
    expect(Object.getOwnPropertyDescriptor(globalThis, 'URL')).toEqual(origUrl);
    expect(Object.getOwnPropertyDescriptor(globalThis, 'document')).toEqual(origDoc);
    expect(activeCsvText).toContain('Pendiente traspaso de Asamblea — ejercicio anterior');
    expect(activeCsvText).toContain('NIF B-3,Resultado del Ejercicio en Curso');
    const ab = await (capturedZip as unknown as Blob).arrayBuffer();
    const unzipped = unzipSync(new Uint8Array(ab));
    const bgCsv = strFromU8(unzipped['Balance_General.csv']!);
    expect(bgCsv).toContain('Pendiente traspaso de Asamblea — ejercicio anterior');
    expect(bgCsv).toContain('NIF B-3,Resultado del Ejercicio en Curso');
  });

  test('4. [AL-15c] Notas por periodo en branding con fallback a comp_${companyId}', async () => {
    expect(supabase).not.toBeNull();
    if (!supabase) return;

    const upserts: Array<Record<string, unknown>> = [];
    const rowsByScope = new Map<string, Record<string, unknown>>([
      [`comp_${COMPANY.id}`, { firm_name: 'Despacho Base', notes_text: 'Nota general fallback', updated_at: '2026-10-01T00:00:00Z' }]
    ]);

    spies.push(
      spyOn(supabase, 'from').mockImplementation((() => ({
        upsert: async (payload: Record<string, unknown>) => {
          upserts.push(payload);
          const key = String(payload.scope_key);
          rowsByScope.set(key, { ...(rowsByScope.get(key) ?? {}), ...payload });
          return { error: null };
        },
        select: () => ({
          eq: (_col: string, scopeKey: string) => {
            const chain = {
              eq: () => chain,
              maybeSingle: async () => ({
                data: rowsByScope.get(scopeKey) ?? null,
                error: null
              })
            };
            return chain;
          }
        })
      })) as unknown as typeof supabase.from)
    );

    const res = await saveDeliverableBranding(
      COMPANY.id,
      { ...DEFAULT_DELIVERABLE_CONFIG, accountantNotes: 'Nota exclusiva Octubre P10' },
      { year: 2026, period: 10 }
    );
    expect(res.savedToCloud).toBe(true);
    expect(upserts.some((u) => u.scope_key === `comp_${COMPANY.id}_2026_P10` && u.notes_text === 'Nota exclusiva Octubre P10')).toBe(true);

    const p10 = await loadDeliverableBranding(COMPANY.id, { year: 2026, period: 10 });
    expect(p10.accountantNotes).toBe('Nota exclusiva Octubre P10');

    const p11 = await loadDeliverableBranding(COMPANY.id, { year: 2026, period: 11 });
    expect(p11.accountantNotes).toBe('Nota general fallback');

    const hookSrc = readReportComponent('src/views/reportes/deliverables/useDeliverableBranding.ts');
    expect(hookSrc).toContain('year?: number');
    expect(hookSrc).toContain('period?: number');
  });

  test('5. [AL-15d] Dashboard retorna los 12 meses ordinarios (1..12) alineados a P13', async () => {
    initDatabase();
    const compId = `comp-dash12-${Date.now()}`;
    db.prepare(
      `INSERT INTO companies (id, name, rfc, regimen_fiscal, codigo_postal, mask_format, current_year, current_period, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(compId, 'Empresa 12M', 'EDO200101AB1', '601', '64000', 'XXX-XX-XXX', 2026, 13, '2026-01-01T00:00:00Z');

    try {
      const res = await dashboardRoutes.request(`/dashboard?companyId=${compId}&year=2026&period=13`);
      expect(res.status).toBe(200);
      const body = (await res.json()) as DashboardSummary;
      expect(body.monthlyTrend).toHaveLength(12);
      expect(body.monthlyTrend.map((m) => m.periodo)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    } finally {
      db.prepare('DELETE FROM companies WHERE id = ?').run(compId);
    }

    const supaDashSrc = readRepo('src/lib/supabase/supabase-reports-dashboard.ts');
    expect(supaDashSrc).toContain('Array.from({ length: 12 }, (_, i) => i + 1)');
    expect(supaDashSrc).toContain('fetchMonthlyTrendPolizas(company.id, y)');
    const trend = readRepo('src/lib/supabase/supabase-dashboard-trend.ts');
    expect(trend).toContain(".gte('polizas.periodo', 1)");
    expect(trend).toContain(".lte('polizas.periodo', 12)");
  });

  test('6. [AL-16a & AL-16b] canManageFiscalConfig y restricciones RBAC para AUXILIAR', () => {
    const ctxSrc = readRepo('src/context/useCompanyEffectiveRole.ts');
    expect(ctxSrc).toContain('canManageFiscalConfig');
    expect(ctxSrc).toContain("['OWNER', 'SOCIO', 'CONTADOR'].includes(effectiveCompanyRole ?? '')");

    const qc = new QueryClient();
    const fielAuxHtml = renderToStaticMarkup(
      createElement(
        ToastProvider,
        null,
        createElement(
          QueryClientProvider,
          { client: qc },
          createElement(SatSoapFielPanel, {
            companyId: COMPANY.id,
            companyRfc: COMPANY.rfc,
            defaultStartDate: '2026-10-01',
            defaultEndDate: '2026-10-31',
            canManageFiscalConfig: false
          })
        )
      )
    );
    expect(fielAuxHtml).toContain('restringida al Contador, Socio o Titular');
    expect(fielAuxHtml).not.toContain('Validar y Guardar e.firma');

    const cellAuxHtml = renderToStaticMarkup(
      createElement(CatalogoActionsCell, {
        row: makeAcc({ id: 'a-clean', code: '102-01-099', name: 'Cuenta Limpia', isAffectable: true }),
        isPeriodLocked: false,
        isReadOnlyClient: false,
        canManageFiscalConfig: false,
        confirmDeleteId: null,
        setConfirmDeleteId: () => {},
        onOpenCreateSubaccount: () => {},
        onOpenLedger: () => {},
        onOpenEditModal: () => {},
        onConfirmDelete: () => {}
      })
    );
    expect(cellAuxHtml).toContain('Solo un Contador o Socio puede eliminar cuentas del catálogo');

    const catHeaderAuxHtml = renderToStaticMarkup(
      createElement(CatalogoHeaderBar, {
        csvImportRef: { current: null },
        isPeriodLocked: false,
        isReadOnlyClient: false,
        canManageFiscalConfig: false,
        filteredCount: 5,
        onImportCsv: () => {},
        onExportCsv: () => {},
        onOpenReclassify: () => {},
        onOpenCreateModal: () => {}
      })
    );
    expect(catHeaderAuxHtml).toContain('Solo un Contador o Socio puede reclasificar movimientos contables');

    const toolsAux = buildPolizasToolsMenuItems({
      currentYear: 2026,
      currentPeriod: 10,
      isReadOnlyClient: false,
      isWriteBlocked: false,
      isCloseYearBlocked: true,
      isCloseYearPending: false,
      hasPolizasToExport: true,
      onExportCsv: () => {},
      onRequestCloseYear: () => {}
    });
    expect(toolsAux.find((i) => i.id === 'close-year')?.disabled).toBe(true);

    const polHeaderSrc = readRepo('src/views/polizas/PolizasHeaderActions.tsx');
    expect(polHeaderSrc).toContain('onCloseYear: () => void | Promise<unknown>');
    expect(polHeaderSrc).toContain('!canManageFiscal');
    const polViewSrc = readRepo('src/views/PolizasView.tsx');
    expect(polViewSrc).toContain('m.closeYearMutation.mutateAsync().catch(() => undefined)');
    const respSrc = readRepo('src/views/ajustes/AjustesRespaldosTab.tsx');
    expect(respSrc).toContain('canManageFiscalConfig');
    const routerSrc = readView('src/router.tsx', 'routerShell.tsx#withOperationalRouteGuard');
    expect(routerSrc).toContain('withOperationalRouteGuard(DespachoMonitorRoutePage)');
    const despachoPageSrc = readRepo('src/views/despacho/DespachoMonitorRoutePage.tsx');
    expect(despachoPageSrc).toContain('canManageFiscalConfig');
    expect(despachoPageSrc).toContain("void navigate({ to: '/', replace: true })");
  });

  test('7. [AL-16c, AL-16d, AL-16e] Oculta CTAs creación en readOnly, sanitiza CURP/RFC Ñ/& y resetea useCatalogoFilters', () => {
    const headerRoHtml = renderToStaticMarkup(
      createElement(AppShellTopHeader, {
        workspaceName: 'Despacho Demo',
        activeCompany: null,
        currentTheme: { bg: 'bg-blue-50', text: 'text-blue-700', border: 'border-blue-200' },
        onOpenCompanySwitcher: () => {},
        onOpenNewCompany: () => {},
        onOpenAuth: () => {},
        stepPeriod: () => {},
        updatePeriod: () => {},
        isPeriodLocked: false,
        isTogglingLock: false,
        onTogglePeriodLock: () => {},
        isReadOnlyClient: true,
        effectiveCompanyRole: 'CLIENTE_LECTURA',
        user: null,
        onSignOut: () => {}
      })
    );
    expect(headerRoHtml).not.toContain('Nueva Empresa');

    const qc = new QueryClient();
    const emptyRoHtml = renderToStaticMarkup(
      createElement(
        ToastProvider,
        null,
        createElement(
          QueryClientProvider,
          { client: qc },
          createElement(WorkspaceEmptyView, {
            workspace: { id: 'ws-1', name: 'Despacho Demo', ownerEmail: 'a@b.mx' },
            isReadOnly: true,
            onRenameWorkspace: async () => {},
            onOpenNewCompanyWizard: () => {},
            onCompanyRestored: () => {}
          })
        )
      )
    );
    expect(emptyRoHtml).not.toContain('Dar de Alta Mi Empresa');
    expect(emptyRoHtml).not.toContain('Probar Empresa Ejemplo');
    expect(emptyRoHtml).not.toContain('Cargar Respaldo de Empresa');
    expect(emptyRoHtml).not.toContain('Renombrar');

    const appShellSrc = readView('src/components/AppShell.tsx', 'MarcoAplicacion', 'EspacioDeTrabajo', 'useAccesosGlobales.ts#useAccesosGlobales');
    expect(appShellSrc).toContain('!isReadOnlyClient && !isReadOnlySupportMode');

    const sanitized = sanitizeSentryString(
      'curp abcd850101hdfrrl09 | rfc1 &ab0101011a2 | rfc2 ÑXX010101AAA | safe XABCD010101AAAY'
    );
    expect(sanitized).toContain('[REDACTED_CURP]');
    expect(sanitized).not.toContain('abcd850101hdfrrl09');
    expect(sanitized).not.toContain('&ab0101011a2');
    expect(sanitized).not.toContain('ÑXX010101AAA');
    expect(sanitized).toContain('XABCD010101AAAY');

    const filtersSrc = readRepo('src/views/catalogo/useCatalogoFilters.ts');
    expect(filtersSrc).toContain('activeCompanyId?: string');
    expect(filtersSrc).toContain('[activeCompanyId]');
    expect(filtersSrc).toContain('setSelectedAccountId(null)');
  });

  test('8. Compuerta: todos los src/ propios <= 350 líneas y 0 `: any` / `as any`', () => {
    const ownedSrc = [
      'src/views/ReportesView.tsx',
      'src/views/reportes/ReportesHeaderBar.tsx',
      'src/views/reportes/useReportesManager.ts',
      'src/shared/engine/extended-statements.engine.ts',
      'src/views/reportes/deliverables/DeliverableNifSummaryDoc.tsx',
      'src/views/reportes/BalanceGeneralTab.tsx',
      'src/views/reportes/deliverables/DeliverableBalanceDoc.tsx',
      'src/lib/excel-deliverable-sheets.ts',
      'src/views/reportes/deliverables/deliverableCsvExport.ts',
      'src/views/reportes/reportesCsvExport.ts',
      'src/lib/supabase/supabase-deliverables-branding.ts',
      'src/views/reportes/deliverables/useDeliverableBranding.ts',
      'src/server/routes/dashboard.routes.ts',
      'src/lib/supabase/supabase-reports-dashboard.ts',
      'src/views/polizas/PolizasHeaderActions.tsx',
      'src/views/PolizasView.tsx',
      'src/context/CompanyContext.tsx',
      'src/views/cfdi/sat-soap/SatSoapFielPanel.tsx',
      'src/views/catalogo/CatalogoActionsCell.tsx',
      'src/views/catalogo/CatalogoHeaderBar.tsx',
      'src/views/ajustes/AjustesRespaldosTab.tsx',
      'src/router.tsx',
      'src/components/shell/AppShellTopHeader.tsx',
      'src/components/AppShell.tsx',
      'src/components/workspace/WorkspaceEmptyView.tsx',
      'src/lib/sentry-sanitizer.ts',
      'src/views/catalogo/useCatalogoFilters.ts'
    ];
    for (const rel of ownedSrc) {
      const content = readRepo(rel);
      const lineCount = content.trimEnd().split(/\r?\n/).length;
      expect(lineCount).toBeLessThanOrEqual(350);
      expect(content).not.toMatch(/:\s*any\b|\bas\s+any\b/);
    }
  });
});
