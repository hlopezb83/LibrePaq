import { readView } from './vistas-codigo';
import { readPolizaComponent } from './polizas-codigo';
import { readReportComponent } from './reportes-codigo';
import { readFiscalPanel } from './fiscal-bancos-codigo';
import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ToastProvider } from '../src/context/ToastContext';
import { strFromU8, unzipSync } from 'fflate';
import { DeliverableBalanceDoc } from '../src/views/reportes/deliverables/DeliverableBalanceDoc';
import { DeliverableBancosCxcDoc } from '../src/views/reportes/deliverables/DeliverableBancosCxcDoc';
import { DeliverableConfigTab } from '../src/views/reportes/deliverables/DeliverableConfigTab';
import { exportAllDeliverablesCsv } from '../src/views/reportes/deliverables/deliverableCsvExport';
import { buildCambiosCapitalNifB4Csv, buildFlujosNifB2Csv } from '../src/views/reportes/deliverables/deliverableCsvNifHelpers';
import { generateDeliverableSummaryText } from '../src/views/reportes/deliverables/deliverableSummaryText';
import { resolveAvailablePeriodYears } from '../src/components/shell/AppShellTopHeaderPeriod';
import { apiClient } from '../src/lib/api-client';
import { buildBalanceGeneralSheetData } from '../src/lib/excel-deliverable-sheets';
import { buildCashFlowSheetData, buildEquityChangesSheetData } from '../src/lib/excel-extended-sheets';
import { supabase } from '../src/lib/supabase';
import {
  loadDeliverableBranding,
  saveDeliverableBranding
} from '../src/lib/supabase/supabase-deliverables-branding';
import { isReadOnlyBlockedMethod, setClientReadOnlyMode } from '../src/lib/support-impersonation';
import { db, initDatabase } from '../src/server/db';
import { createCompanyRecord, deleteCompanyRecord } from '../src/server/repositories/companies.repo';
import {
  acceptPendingInvitesRepo,
  ensureDespachoRbacTables,
  inviteWorkspaceMemberRepo,
  updateWorkspaceMemberRoleRepo
} from '../src/server/repositories/workspace-members.repo';
import { satRoutes } from '../src/server/routes/sat.routes';
import { computeExtendedFinancialStatements } from '../src/shared/engine/extended-statements.engine';
import { buildIncomeStatement12ColCsv, computeMonthlyIncomeStatement12Col } from '../src/shared/engine/income-statement-12m.engine';
import type {
  Account,
  AccountWithBalance,
  BankReconciliationResponse,
  Company,
  FinancialStatementsResponse,
  Poliza
} from '../src/shared/types';
import { CatalogoActionsCell } from '../src/views/catalogo/CatalogoActionsCell';
import { CatalogoHeaderBar } from '../src/views/catalogo/CatalogoHeaderBar';
import { InpcCatalogModal } from '../src/views/fiscal-bancos/InpcCatalogModal';
import { BalanceGeneralTab } from '../src/views/reportes/BalanceGeneralTab';
import { DossierEntregablesTab } from '../src/views/reportes/DossierEntregablesTab';
import { ReportesHeaderBar } from '../src/views/reportes/ReportesHeaderBar';
import { exportActiveReportCsv } from '../src/views/reportes/reportesCsvExport';

const ROOT = resolve(import.meta.dir, '..');
const readRepo = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8');

const COMPANY: Company = {
  id: 'comp-r29-test',
  name: 'Comercializadora del Norte S.A. de C.V.',
  rfc: 'CNO210101AB1',
  regimenFiscal: '601 - General de Ley Personas Morales',
  codigoPostal: '64000',
  maskFormat: 'XXX-XX-XXX',
  currentYear: 2026,
  currentPeriod: 10,
  createdAt: '2026-01-01T00:00:00Z',
  organizationId: 'org-r29-1'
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

describe('Ronda 29 Ola 4: CR-01, AL-01/03/11/14, ME-S4-01..07, H-05/06 y Quick Wins UX', () => {
  const spies: Array<{ mockRestore: () => void }> = [];

  afterEach(() => {
    setClientReadOnlyMode(false);
    while (spies.length > 0) spies.pop()?.mockRestore();
  });

  test('1. [CR-01 & ME-S4-02] saveDeliverableBranding desacopla org de periodError y evita resurrección de logo eliminado', async () => {
    const upsertedPayloads: Array<{ scope_key?: string; logo_data_url?: unknown }> = [];
    if (supabase) {
      spies.push(
        spyOn(supabase, 'from').mockImplementation((() => ({
          upsert: async (payload: { scope_key?: string; logo_data_url?: unknown }) => {
            upsertedPayloads.push(payload);
            if (payload.scope_key?.includes('_P')) {
              return { error: { message: 'violates chk_despacho_branding_scope_key' } };
            }
            return { error: null };
          }
        })) as unknown as typeof supabase.from)
      );
      const res = await saveDeliverableBranding(
        COMPANY.id,
        {
          firmName: 'Despacho R29',
          preparerName: 'Auxiliar',
          auditorName: 'C.P. Auditor',
          auditorCedula: '123456',
          legalRepName: 'Rep Legal',
          legalRepTitle: 'Director',
          issuanceCity: 'Monterrey',
          logoDataUrl: '',
          accountantNotes: 'Nota de octubre'
        },
        { organizationId: COMPANY.organizationId, saveAtOrgLevel: true, year: 2026, period: 10 }
      );
      expect(res.savedToCloud).toBe(false);
      const compPayload = upsertedPayloads.find((p) => p.scope_key === `comp_${COMPANY.id}`);
      const orgPayload = upsertedPayloads.find((p) => p.scope_key === `org_${COMPANY.organizationId}`);
      expect(compPayload?.logo_data_url).toBe('');
      expect(orgPayload?.logo_data_url).toBe('');

      spies.pop()?.mockRestore();
      spies.push(
        spyOn(supabase, 'from').mockImplementation((() => ({
          select: () => ({
            eq: (_col: string, val: string) => ({
              eq: () => ({
                maybeSingle: async () => {
                  if (val === `comp_${COMPANY.id}`) {
                    return {
                      data: {
                        scope_key: val,
                        firm_name: 'Despacho R29',
                        logo_data_url: '',
                        updated_at: '2026-11-28T12:00:00Z'
                      },
                      error: null
                    };
                  }
                  return { data: null, error: null };
                }
              }),
              maybeSingle: async () => {
                if (val === `org_${COMPANY.organizationId}`) {
                  return {
                    data: {
                      scope_key: val,
                      firm_name: 'Despacho R29',
                      logo_data_url: 'data:image/png;base64,ORGLOGO',
                      updated_at: '2026-11-28T10:00:00Z'
                    },
                    error: null
                  };
                }
                return { data: null, error: null };
              }
            })
          })
        })) as unknown as typeof supabase.from)
      );
      const loadedCleared = await loadDeliverableBranding(COMPANY.id, {
        organizationId: COMPANY.organizationId,
        year: 2026,
        period: 10
      });
      expect(loadedCleared.logoDataUrl).toBe('');
    } else {
      const src = readRepo('src/lib/supabase/supabase-deliverables-branding.ts');
      expect(src).toContain('if (!error && options?.saveAtOrgLevel && options?.organizationId)');
      expect(src).toContain("logo_data_url: config.logoDataUrl ? config.logoDataUrl : ''");
    }
  });

  test('2. [AL-01] buildCashFlowSheetData y buildFlujosNifB2Csv iteran actividadesOperacion con cuadre exacto y usan (305/Neto)', () => {
    const ext = computeExtendedFinancialStatements({
      company: COMPANY,
      ejercicio: 2026,
      periodo: 10,
      currentTrialBalance: [
        makeAcc({ id: 'b1', code: '102-01-001', name: 'Bancos', satGroupCode: '102.01', initialBalanceComputed: 0, finalBalance: 700 }),
        makeAcc({ id: 'i1', code: '401-01-001', name: 'Ventas', type: 'INGRESOS', nature: 'ACREEDORA', satGroupCode: '401.01', finalBalance: 1000 }),
        makeAcc({ id: 'isr1', code: '611-01-001', name: 'ISR del Ejercicio', type: 'GASTOS', nature: 'DEUDORA', satGroupCode: '611.01', finalBalance: 300 })
      ]
    });

    expect(ext.cashFlow.actividadesOperacion.some((i) => i.code === 'UAI')).toBe(true);
    expect(ext.cashFlow.actividadesOperacion.some((i) => i.code === 'ISR_PAG')).toBe(true);

    const cfSheet = buildCashFlowSheetData(ext, 'Octubre');
    const opStart = cfSheet.findIndex((r) => (r[0] as { value?: unknown })?.value === 'ACTIVIDADES DE OPERACIÓN');
    const opEnd = cfSheet.findIndex((r) => (r[0] as { value?: unknown })?.value === 'FLUJO NETO DE OPERACIÓN');
    expect(opStart).toBeGreaterThan(-1);
    expect(opEnd).toBeGreaterThan(opStart);
    const xlsxOpSum = cfSheet
      .slice(opStart, opEnd)
      .reduce((acc, r) => acc + Number((r[3] as { value?: unknown })?.value ?? 0), 0);
    expect(xlsxOpSum).toBe(ext.cashFlow.flujoNetoOperacion);

    const cfCsv = buildFlujosNifB2Csv(ext);
    const csvOpEnd = cfCsv.rows.findIndex((r) => r[0] === 'FLUJO NETO DE OPERACIÓN');
    const csvOpSum = cfCsv.rows
      .slice(0, csvOpEnd)
      .reduce((acc, r) => acc + Number(r[3] ?? 0), 0);
    expect(csvOpSum).toBe(ext.cashFlow.flujoNetoOperacion);

    const eqSheet = buildEquityChangesSheetData(ext, 'Octubre');
    expect(JSON.stringify(eqSheet[4])).toContain('Resultado del Ejercicio (305/Neto)');
    expect(JSON.stringify(eqSheet[4])).not.toContain('302/Neto');
    const eqCsv = buildCambiosCapitalNifB4Csv(ext);
    expect(eqCsv.headers).toContain('Resultado del Ejercicio (305/Neto)');
    expect(eqCsv.headers).not.toContain('Resultado del Ejercicio (302/Neto)');
  });

  test('3. [AL-11 & ME-S4-01/03] Notas por mes/año en ConfigTab, segmentLabel en summary y branding en FlujosCapitalTab', () => {
    const configHtml = renderToStaticMarkup(
      createElement(DeliverableConfigTab, {
        firmName: 'Despacho',
        setFirmName: () => {},
        preparerName: 'Aux',
        setPreparerName: () => {},
        issuanceCity: 'MTY',
        setIssuanceCity: () => {},
        issuanceDate: '2026-10-31',
        setIssuanceDate: () => {},
        auditorName: 'Auditor',
        setAuditorName: () => {},
        auditorCedula: '123',
        setAuditorCedula: () => {},
        legalRepName: 'Rep',
        setLegalRepName: () => {},
        legalRepTitle: 'Dir',
        setLegalRepTitle: () => {},
        logoDataUrl: '',
        setLogoDataUrl: () => {},
        accountantNotes: 'Nota Oct',
        setAccountantNotes: () => {},
        includeCoverRatios: true,
        setIncludeCoverRatios: () => {},
        includeBalanza: true,
        setIncludeBalanza: () => {},
        includeResultados: true,
        setIncludeResultados: () => {},
        includeBalance: true,
        setIncludeBalance: () => {},
        includeNifAging: true,
        setIncludeNifAging: () => {},
        includeDia17: true,
        setIncludeDia17: () => {},
        year: 2026,
        period: 10,
        onPreviewDossier: () => {}
      })
    );
    expect(configHtml).toContain('Notas Ejecutivas del Contador / Observaciones a Socios (Octubre 2026)');

    expect(readReportComponent('src/views/reportes/deliverables/useExecutiveDeliverables.ts')).toContain(
      'useDeliverableBranding(company, isReadOnly, year, period)'
    );
    expect(readReportComponent('src/views/reportes/BalanceGeneralTab.tsx')).toContain(
      'year: ejercicio, period: effectivePeriod'
    );
    expect(readReportComponent('src/views/reportes/EstadoResultadosTab.tsx')).toContain(
      'year: ejercicio, period: effectivePeriod'
    );
    expect(readReportComponent('src/views/reportes/FlujosCapitalTab.tsx')).toContain(
      'exportExtendedStatementsXlsx({ data, mesNombre, branding: sig })'
    );

    const summary = generateDeliverableSummaryText({
      company: COMPANY,
      year: 2026,
      mesNombre: 'Octubre',
      issuanceCity: 'Monterrey',
      issuanceDate: '2026-10-31',
      firmName: 'Despacho R29',
      auditorName: 'C.P. Auditor',
      auditorCedula: '999999',
      legalRepName: 'Rep Legal',
      legalRepTitle: 'Director',
      reportsData: {
        company: COMPANY,
        ejercicio: 2026,
        periodo: 10,
        trialBalance: [],
        totals: { initialDeudor: 0, initialAcreedor: 0, totalCargos: 0, totalAbonos: 0, finalDeudor: 0, finalAcreedor: 0 },
        incomeStatement: {
          ingresos: [],
          costos: [],
          gastos: [],
          totalIngresos: 100,
          totalCostos: 40,
          utilidadBruta: 60,
          totalGastos: 20,
          utilidadNeta: 40
        },
        balanceSheet: {
          activos: [],
          pasivos: [],
          capital: [],
          totalActivo: 100,
          totalPasivo: 60,
          totalCapitalBase: 0,
          utilidadEjercicio: 40,
          totalPasivoMasCapital: 100,
          isBalanced: true
        }
      },
      fiscalData: null,
      formatVerticalPct: (a, b) => (b ? `${((a / b) * 100).toFixed(1)}%` : '0.0%'),
      selectedSegmentLabel: 'NTE — Norte'
    });
    expect(summary).toContain('SEGMENTO: NTE — Norte');
  });

  test('4. [ME-S4-04/05/06/07] Portal/Header/Dossier sin BALANZA para CLIENTE_LECTURA, % Mes + 12COL CSV, (=) unificado y 305-02-001', () => {
    const portalSrc = readView('src/views/dashboard/DashboardClientPortalSection.tsx', 'ResumenCliente', 'AccesosCliente');
    expect(portalSrc).not.toContain("tab: 'BALANZA'");

    const dossierClientHtml = renderToStaticMarkup(
      createElement(
        ToastProvider,
        null,
        createElement(DossierEntregablesTab, {
          mesNombre: 'Octubre',
          ejercicio: 2026,
          periodo: 10,
          totals: { finalDeudor: 1000 },
          incomeStatement: { utilidadNeta: 200 },
          balanceSheet: { totalActivo: 1000 },
          isReadOnlyClient: true,
          onOpenDeliverablesModal: () => {}
        })
      )
    );
    expect(dossierClientHtml).not.toContain('Balanza de Comprobación');
    expect(dossierClientHtml).toContain('Estado de Resultados');

    const headerClientEntregables = renderToStaticMarkup(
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
    expect(headerClientEntregables).not.toContain('Balanza (.CSV)');

    const headerClientResultados = renderToStaticMarkup(
      createElement(ReportesHeaderBar, {
        company: COMPANY,
        mesNombre: 'Octubre',
        ejercicio: 2026,
        periodo: 10,
        activeTab: 'RESULTADOS',
        isReadOnlyClient: true,
        onTabChange: () => {},
        onOpenDeliverables: () => {},
        onExportCsv: () => {}
      })
    );
    expect(headerClientResultados).toContain('Excel (.CSV)');

    const mgrSrc = readReportComponent('src/views/reportes/useReportesManager.ts');
    expect(mgrSrc).toContain("enabled: Boolean(activeCompanyId && activeTab === 'ANUAL' && !isReadOnlyClient)");
    // Las consultas operativas de CFDI y pólizas tampoco se activan sobre la balanza simulada.
    expect(mgrSrc.split("enabled: Boolean(operational && activeCompanyId && activeTab === 'BALANZA' && !isReadOnlyClient)").length - 1).toBe(2);
    expect(mgrSrc).toContain("const preview = !isReadOnlyClient && ['BALANZA','BALANCE','RESULTADOS'].includes(activeTab)");

    const accs: Account[] = [
      makeAcc({ id: 'ing', code: '401-01-001', name: 'Ventas', type: 'INGRESOS', nature: 'ACREEDORA', satGroupCode: '401.01' }),
      makeAcc({ id: 'cos', code: '501-01-001', name: 'Costo', type: 'COSTOS', nature: 'DEUDORA', satGroupCode: '501.01' }),
      makeAcc({ id: 'gas', code: '601-01-001', name: 'Gastos', type: 'GASTOS', nature: 'DEUDORA', satGroupCode: '601.01' })
    ];
    const pols: Poliza[] = [
      {
        id: 'p-loss',
        companyId: COMPANY.id,
        tipo: 'DIARIO',
        folio: 1,
        fecha: '2026-10-15',
        ejercicio: 2026,
        periodo: 10,
        concepto: 'Operación con pérdida',
        totalCargos: 1000,
        totalAbonos: 1000,
        isBalanced: true,
        cfdiUuid: null,
        origin: 'MANUAL',
        createdAt: '2026-10-15T00:00:00Z',
        movements: [
          { id: 'm1', polizaId: 'p-loss', accountId: 'ing', accountCode: '401-01-001', accountName: 'Ventas', cfdiUuid: null, referencia: '', concepto: '', cargo: 0, abono: 100 },
          { id: 'm2', polizaId: 'p-loss', accountId: 'cos', accountCode: '501-01-001', accountName: 'Costo', cfdiUuid: null, referencia: '', concepto: '', cargo: 400, abono: 0 },
          { id: 'm3', polizaId: 'p-loss', accountId: 'gas', accountCode: '601-01-001', accountName: 'Gastos', cfdiUuid: null, referencia: '', concepto: '', cargo: 600, abono: 0 }
        ]
      }
    ];
    const data12 = computeMonthlyIncomeStatement12Col(COMPANY, accs, pols, 2026);
    const csv12 = buildIncomeStatement12ColCsv(data12, COMPANY, 'NTE — Norte');
    expect(csv12).toContain('(=) Pérdida Bruta');
    expect(csv12).toContain('(=) Pérdida de Operación');
    expect(csv12).toContain('(=) Pérdida antes de Impuestos');
    expect(csv12).toContain('(=) Pérdida Neta del Ejercicio');
    expect(csv12).not.toContain('(-) Pérdida Bruta');

    let downloadedName = '';
    let downloadedText = '';
    const g = globalThis as Record<string, unknown>;
    const hadDocument = 'document' in g;
    const prevDocument = g.document;
    const prevBlob = g.Blob;
    const prevURL = g.URL;
    try {
      g.document = {
        createElement: () => ({
          set href(_v: string) {},
          set download(name: string) {
            downloadedName = name;
          },
          click: () => {}
        }),
        body: { appendChild: () => {}, removeChild: () => {} }
      };
      g.Blob = class {
        constructor(parts: BlobPart[]) {
          downloadedText = parts.map((p) => (typeof p === 'string' ? p : '')).join('');
        }
      } as unknown as typeof Blob;
      g.URL = { createObjectURL: () => 'blob:r29', revokeObjectURL: () => {} };

      const priorLoss305 = makeAcc({
        id: 'c305-02',
        code: '305-02-001',
        name: 'Pérdida de Ejercicios Anteriores',
        type: 'CAPITAL',
        nature: 'DEUDORA',
        satGroupCode: '305.02',
        finalBalance: 2500
      });
      const reportsWith30502: FinancialStatementsResponse = {
        company: COMPANY,
        ejercicio: 2026,
        periodo: 10,
        trialBalance: [priorLoss305],
        totals: { initialDeudor: 0, initialAcreedor: 0, totalCargos: 0, totalAbonos: 0, finalDeudor: 0, finalAcreedor: 0 },
        incomeStatement: {
          ingresos: [makeAcc({ id: 'i1', code: '401-01-001', name: 'Ventas', type: 'INGRESOS', nature: 'ACREEDORA', periodCredits: 500, finalBalance: 1000 })],
          costos: [],
          gastos: [],
          totalIngresos: 1000,
          totalCostos: 0,
          utilidadBruta: 1000,
          totalGastos: 0,
          utilidadNeta: 1000,
          periodTotals: {
            totalIngresos: 500,
            totalCostos: 0,
            utilidadBruta: 500,
            totalGastos: 0,
            utilidadOperativa: 500,
            totalRifProductos: 0,
            totalRifGastos: 0,
            rifNeto: 0,
            utilidadAntesImpuestos: 500,
            totalIsr: 0,
            utilidadNeta: 500
          }
        },
        balanceSheet: {
          activos: [],
          pasivos: [],
          capital: [priorLoss305],
          totalActivo: 1000,
          totalPasivo: 0,
          totalCapitalBase: -2500,
          utilidadEjercicio: 1000,
          totalPasivoMasCapital: 1000,
          isBalanced: true,
          nifB6: {
            activoCirculante: [],
            totalActivoCirculante: 1000,
            activoNoCirculante: [],
            totalActivoNoCirculante: 0,
            pasivoCortoPlazo: [],
            totalPasivoCortoPlazo: 0,
            pasivoLargoPlazo: [],
            totalPasivoLargoPlazo: 0,
            capitalContribuido: [],
            totalCapitalContribuido: 0,
            capitalGanado: [priorLoss305],
            totalCapitalGanado: -1500
          }
        }
      };

      exportActiveReportCsv({ activeTab: 'RESULTADOS', data: reportsWith30502, segmentLabel: 'NTE — Norte' });
      expect(downloadedText).toContain('Del Mes MXN,% Mes,Mes Ant. MXN');

      exportActiveReportCsv({
        activeTab: 'RESULTADOS',
        data: reportsWith30502,
        segmentLabel: 'NTE — Norte',
        incomeStatement12Col: data12
      });
      expect(downloadedName).toContain('Estado_Resultados_12M_');
      expect(downloadedName).toContain('NTE');

      exportActiveReportCsv({ activeTab: 'BALANCE', data: reportsWith30502 });
      expect(downloadedText).toContain('305-02-001,Pérdida de Ejercicios Anteriores (Pendiente traspaso de Asamblea — ejercicio anterior)');
      expect(downloadedText).toContain('UTILIDAD EJERCICIO,NIF B-3,Resultado del Ejercicio en Curso');

      const balSheet = buildBalanceGeneralSheetData(reportsWith30502, COMPANY, 2026, 10, 'Octubre', false);
      expect(JSON.stringify(balSheet)).toContain('Pendiente traspaso de Asamblea — ejercicio anterior');
      expect(JSON.stringify(balSheet)).toContain('NIF B-3');

      const balDocHtml = renderToStaticMarkup(
        createElement(DeliverableBalanceDoc, {
          company: COMPANY,
          year: 2026,
          period: 10,
          mesNombre: 'Octubre',
          firmName: 'Despacho',
          issuanceDate: '2026-10-31',
          balanceSheet: reportsWith30502.balanceSheet,
          auditorName: 'Auditor',
          auditorCedula: '123',
          legalRepName: 'Rep',
          legalRepTitle: 'Dir'
        })
      );
      expect(balDocHtml).toContain('Pendiente traspaso de Asamblea — ejercicio anterior');
      expect(balDocHtml).toContain('NIF B-3');

      const bgTabHtml = renderToStaticMarkup(
        createElement(
          QueryClientProvider,
          { client: new QueryClient() },
          createElement(BalanceGeneralTab, {
            company: COMPANY,
            ejercicio: 2026,
            periodo: 10,
            mesNombre: 'Octubre',
            balanceSheet: reportsWith30502.balanceSheet,
            onSelectAccount: () => {}
          })
        )
      );
      expect(bgTabHtml).toContain('Pendiente traspaso de Asamblea — ejercicio anterior');
      expect(bgTabHtml).toContain('Resultado (Utilidad) del Ejercicio en Curso (NIF B-3)');

      let capturedZip: Uint8Array | null = null;
      g.Blob = class {
        constructor(parts: BlobPart[]) {
          capturedZip = parts[0] instanceof Uint8Array ? parts[0] : new Uint8Array(parts[0] as ArrayBuffer);
        }
      } as unknown as typeof Blob;
      exportAllDeliverablesCsv({
        reportsData: reportsWith30502,
        fiscalData: null,
        company: COMPANY,
        year: 2026,
        period: 10,
        formatVerticalPct: (a, b) => (b ? `${((a / b) * 100).toFixed(1)}%` : '0.0%'),
        includeBalance: true,
        includeBalanza: false,
        includeResultados: false,
        includeDia17: false,
        includeNifAging: false
      });
      const balanceCsvEntry = capturedZip ? unzipSync(capturedZip)['Balance_General.csv'] : undefined;
      expect(balanceCsvEntry).toBeDefined();
      expect(strFromU8(balanceCsvEntry!)).toContain('NIF B-3,Resultado del Ejercicio en Curso');
    } finally {
      if (hadDocument) g.document = prevDocument;
      else delete g.document;
      g.Blob = prevBlob;
      g.URL = prevURL;
    }
  });

  test('5. [AL-03, AL-14, H-05, H-06] Route guard espera isRoleResolving, GET /sat/requests exige AUXILIAR, INPC/apiClient/backup protegidos', async () => {
    const ctxSrc = readRepo('src/context/useCompanyEffectiveRole.ts');
    expect(ctxSrc).toContain('isRoleResolving: isRoleUnresolved');
    const routerSrc = readView('src/router.tsx', 'routerShell.tsx#withOperationalRouteGuard');
    expect(routerSrc).toContain('if (isLoading || isRoleResolving) return;');
    expect(readRepo('src/views/ajustes/useAjustesEfirma.ts')).toContain('!isReadOnlyClient');

    initDatabase();
    ensureDespachoRbacTables(db);
    const ownerId = `owner_r29_${Date.now()}`;
    const wsId = `ws_${ownerId.slice(0, 8)}`;
    const uid = `u-r29-${Date.now()}`;
    const email = `cliente-${Date.now()}@r29.mx`;
    const comp = createCompanyRecord({
      name: 'Emp R29',
      rfc: 'ER290101AA1',
      regimenFiscal: '601 - General de Ley Personas Morales',
      codigoPostal: '64000',
      userId: ownerId
    });
    const member = inviteWorkspaceMemberRepo({
      workspaceId: wsId,
      email,
      role: 'CLIENTE_LECTURA',
      companyIds: [comp.id]
    });
    acceptPendingInvitesRepo(uid, email);

    try {
      const resDenied = await satRoutes.request(`/sat/requests?companyId=${comp.id}`, {
        headers: { 'x-user-id': uid, 'x-user-email': email }
      });
      expect(resDenied.status).toBe(403);

      updateWorkspaceMemberRoleRepo(wsId, member.id, 'AUXILIAR');
      const resAllowed = await satRoutes.request(`/sat/requests?companyId=${comp.id}`, {
        headers: { 'x-user-id': uid, 'x-user-email': email }
      });
      expect(resAllowed.status).toBe(200);
    } finally {
      db.prepare('DELETE FROM workspace_members WHERE workspace_id = ?').run(wsId);
      deleteCompanyRecord(comp.id, ownerId);
    }

    const inpcAuxHtml = renderToStaticMarkup(
      createElement(
        ToastProvider,
        null,
        createElement(
          QueryClientProvider,
          { client: new QueryClient() },
          createElement(InpcCatalogModal, {
            isOpen: true,
            onClose: () => {},
            activeYear: 2026,
            companyId: comp.id,
            canManageFiscalConfig: false
          })
        )
      )
    );
    expect(inpcAuxHtml).not.toContain('Guardar INPC');
    expect(inpcAuxHtml).toContain('Edición restringida');
    expect(readFiscalPanel('ActivosFijosTab')).toContain('canManageFiscalConfig={canManageFiscalConfig}');

    const apiSrc = readRepo('src/lib/api-client.ts');
    expect(apiSrc).toContain('Object.prototype.hasOwnProperty.call');
    expect(apiSrc).not.toContain('prop in supabaseCloudApi');
    expect(apiSrc).toContain('Promise.reject(new Error(getReadOnlyWriteErrorMessage()))');

    expect(isReadOnlyBlockedMethod('exportCompanyBackup')).toBe(false);
    setClientReadOnlyMode(true);
    expect(isReadOnlyBlockedMethod('exportCompanyBackup')).toBe(true);
    let rejectedMsg = '';
    await apiClient.createPoliza({} as never).catch((err: unknown) => {
      rejectedMsg = err instanceof Error ? err.message : String(err);
    });
    expect(rejectedMsg).toMatch(/solo lectura/i);
  });

  test('6. [Top 10 Quick Wins UI/UX] Teclado, rango dinámico de años, contraste text-[11px], tabular-nums y copy Soporte vs Cliente', () => {
    expect(resolveAvailablePeriodYears(2027, 2026)).toContain(2028);
    expect(resolveAvailablePeriodYears(2028, 2028)).toContain(2029);
    expect(readView('src/components/onboarding/WizardStep1Identity.tsx', 'IdentidadEmpresa', 'PeriodoInicial')).toContain('resolveAvailablePeriodYears(currentYear)');

    const switcherSrc = readView('src/components/company-switcher/CompanySwitcherModal.tsx', 'CambioEmpresa', 'EmpresasDisponibles');
    expect(switcherSrc).toContain('aria-activedescendant');
    expect(switcherSrc).toContain("e.key === 'ArrowDown'");
    expect(switcherSrc).toContain("e.key === 'ArrowUp'");

    const catKbSrc = readView('src/views/catalogo/useCatalogoKeyboardNavigation.ts', 'atajosFila.ts#manejarFila');
    expect(catKbSrc).toContain('isRowShortcutKey');
    expect(catKbSrc).toContain("e.key === 'F2'");
    expect(catKbSrc).toContain("e.key === 'Insert'");
    expect(catKbSrc).toContain("e.key === 'Home'");
    expect(catKbSrc).toContain("e.key === 'End'");

    expect(readRepo('src/views/polizas/usePolizasKeyboardShortcuts.ts')).toContain("e.key === 'F3'");
    expect(readRepo('src/views/cfdi/useAddCfdiViewActions.ts')).toContain("e.key === 'F3'");

    const satReconSrc = readRepo('src/views/cfdi/SatMetadataReconcileModal.tsx');
    const satRowSrc = readRepo('src/views/cfdi/SatMetadataFindingRow.tsx');
    expect(satRowSrc).toContain('CANCELLED_ABSENT_IN_VAULT');
    expect(satReconSrc).not.toContain('text-[10px]');
    expect(satRowSrc).not.toContain('text-[10px]');
    expect(readRepo('src/views/cfdi/sat-soap/SatSoapFielPanel.tsx')).not.toContain('text-[10px]');

    const nifDocSrc = readRepo('src/views/reportes/deliverables/DeliverableNifSummaryDoc.tsx');
    expect(nifDocSrc).not.toContain('text-[10px]');
    expect(nifDocSrc).not.toContain('text-slate-500');

    expect(readPolizaComponent('src/views/polizas/PolizaMovementsTable.tsx')).toContain('scrollIntoView');
    expect(readPolizaComponent('src/views/polizas/PolizaEditorModal.tsx')).toContain('submitLock.runLocked');
    expect(readRepo('src/views/PolizasView.tsx')).toContain('m.savePolizaMutation.mutateAsync()');
    expect(readRepo('src/views/polizas/PolizasFilterBar.tsx')).toContain('onCloseYear: () => void | Promise<unknown>');

    const supportHeaderHtml = renderToStaticMarkup(
      createElement(CatalogoHeaderBar, {
        csvImportRef: { current: null },
        isReadOnlyClient: true,
        isReadOnlySupportMode: true,
        onImportCsv: () => {},
        onExportCsv: () => {},
        onOpenCreateModal: () => {}
      })
    );
    expect(supportHeaderHtml).toContain('Modo Soporte (solo lectura)');
    expect(supportHeaderHtml).not.toContain('Tu rol Cliente (Solo lectura)');

    const supportCellHtml = renderToStaticMarkup(
      createElement(CatalogoActionsCell, {
        row: makeAcc({ id: 'a1', code: '101-01-001', level: 3 }),
        isPeriodLocked: false,
        isReadOnlyClient: true,
        isReadOnlySupportMode: true,
        confirmDeleteId: null,
        setConfirmDeleteId: () => {},
        onOpenCreateSubaccount: () => {},
        onOpenLedger: () => {},
        onOpenEditModal: () => {},
        onConfirmDelete: () => {}
      })
    );
    expect(supportCellHtml).toContain('Modo Soporte (solo lectura)');

    const manyPending = Array.from({ length: 14 }, (_, i) => ({
      id: `bl-${i}`,
      companyId: COMPANY.id,
      accountId: 'b1',
      fecha: '2026-10-10',
      ejercicio: 2026,
      periodo: 10,
      referencia: `REF-${i}`,
      descripcion: `Mov ${i}`,
      cargoBanco: 100,
      abonoBanco: 0,
      matchedMovementId: null,
      matchedPolizaFolio: null
    }));
    const recon: BankReconciliationResponse = {
      account: makeAcc({ id: 'b1', code: '102-01-001', name: 'BBVA' }),
      ejercicio: 2026,
      periodo: 10,
      statementLines: manyPending,
      bookMovements: [],
      summary: {
        saldoInicialLibros: 500,
        saldoFinalLibros: 1000,
        totalDepositosBanco: 1400,
        totalRetirosBanco: 0,
        movimientosConciliados: 0,
        movimientosPendientesBanco: 14,
        movimientosPendientesLibros: 0,
        saldoBancoCierre: 1000
      }
    };
    const bancosDocHtml = renderToStaticMarkup(
      createElement(DeliverableBancosCxcDoc, {
        company: COMPANY,
        year: 2026,
        period: 10,
        mesNombre: 'Octubre',
        firmName: 'Despacho',
        issuanceDate: '2026-10-31',
        bankReconciliations: [recon],
        auditorName: 'Auditor',
        auditorCedula: '123',
        legalRepName: 'Rep',
        legalRepTitle: 'Dir'
      })
    );
    expect(bancosDocHtml).toContain('tabular-nums');
    expect(bancosDocHtml).toContain('partida(s) adicionales fuera de esta vista PDF');
  });
});
