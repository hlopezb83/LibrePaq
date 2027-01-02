import { empresaDePrueba } from './datos-contables';
import { readView } from './vistas-codigo';
import { comprobarFuentes, readComponent } from './componentes-codigo';
import { readFiscalAction } from './fiscal-bancos-codigo';
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { strFromU8, unzipSync } from 'fflate';
import { exportAllDeliverablesCsv } from '../src/views/reportes/deliverables/deliverableCsvExport';
import {
  resolveAvailablePeriodYears,
  resolveTopHeaderPeriodStep
} from '../src/components/shell/AppShellTopHeaderPeriod';
import { Kbd } from '../src/components/ui/Kbd';
import { fetchDespachoMonitorCloud } from '../src/lib/supabase/supabase-despacho-monitor-cloud';
import { getSeedAccountsForPreset } from '../src/shared/catalogs/base-accounts.seed';
import { computeExtendedFinancialStatements } from '../src/shared/engine/extended-statements.engine';
import { computeExecutiveFinancialRatios } from '../src/shared/engine/financial-ratios.engine';
import { computeFinancialStatementsData } from '../src/shared/engine/financial-reports.engine';
import type {
  AccountWithBalance,
  Company,
  CxcCxpAgingResponse
} from '../src/shared/types';
import type { CxcCxpPartyStatementGroup } from '../src/shared/engine/cxc-cxp-helpers';
import {
  filterCompaniesForWorkspace,
  resolveWorkspaceIdForCompany
} from '../src/views/ajustes/ajustesEquipoHelpers';
import { buildCxcCxpStatementPdfHtml } from '../src/views/fiscal-bancos/CxcCxpExport';
import { getEffectiveSatDepRate } from '../src/views/fiscal-bancos/useActivosFijos';

const readSrc = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8');

function makeCompany(overrides: Partial<Company> = {}): Company {
  return {
    id: 'comp_1', name: 'Empresa Demo SA de CV', rfc: 'EMP210101AB1',
    ...empresaDePrueba,
    regimenFiscal: '601 - General de Ley Personas Morales', codigoPostal: '64000',
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides
  };
}

describe('Ronda 24 — Ola 4: Monitor Cloud, Dossier/CxC, Portal Cliente, Seguridad UI y Quick Wins', () => {
  test('1. [INT-12] fetchDespachoMonitorCloud agrupa RPC por (currentYear, currentPeriod) y calcula REP 2.0 desde related_docs', async () => {
    const compA = makeCompany({ id: 'c_a', rfc: 'AAA210101AA1', currentYear: 2026, currentPeriod: 10, regimenFiscal: '626 - RESICO PM' });
    const compB = makeCompany({ id: 'c_b', rfc: 'BBB210101BB1', currentYear: 2025, currentPeriod: 12, regimenFiscal: '601 - General' });
    const rpcCalls: Array<{ fn: string; params: Record<string, unknown> }> = [];
    let selectedCols = '';

    const fakeClient = {
      rpc: async (fn: string, params: Record<string, unknown>) => {
        if (fn === 'fiscal_iva_monitor') return { data: { c_a:{ credit:20000, expense:0 } }, error:null };
        rpcCalls.push({ fn, params });
        if (params.p_ejercicio === 2026 && params.p_periodo === 10) {
          return {
            data: [
              { company_id: 'c_a', pending_cfdis_count: 1, month_cfdis_count: 1, efos_alerts_count: 0, pending_bank_lines_count: 0, period_locked: false, has_saved_tax_params: true, fiel_valid_to: '2028-01-01', has_fiel: true },
              { company_id: 'c_b', pending_cfdis_count: 99, month_cfdis_count: 99, efos_alerts_count: 0, pending_bank_lines_count: 0, period_locked: true, has_saved_tax_params: false, fiel_valid_to: null, has_fiel: false }
            ],
            error: null
          };
        }
        return {
          data: [
            { company_id: 'c_a', pending_cfdis_count: 88, month_cfdis_count: 88, efos_alerts_count: 0, pending_bank_lines_count: 0, period_locked: true, has_saved_tax_params: false, fiel_valid_to: null, has_fiel: false },
            { company_id: 'c_b', pending_cfdis_count: 0, month_cfdis_count: 2, efos_alerts_count: 0, pending_bank_lines_count: 0, period_locked: false, has_saved_tax_params: true, fiel_valid_to: '2028-06-01', has_fiel: true }
          ],
          error: null
        };
      },
      from: (table: string) => {
        const builder = {
          select: (cols: string) => {
            if (table === 'cfdi_documents') selectedCols = cols;
            return builder;
          },
          in: () => builder,
          gte: () => builder,
          is: () => builder,
          order: () => builder,
          range: async () => {
            if (table === 'cfdi_documents') {
              return {
                data: [
                  {
                    id: 'rep_1',
                    company_id: 'c_a',
                    fecha: '2026-10-15',
                    fecha_pago: '2026-10-15',
                    tipo_comprobante: 'P',
                    direction: 'EMITIDO',
                    metodo_pago: 'PUE',
                    status_sat: 'VIGENTE',
                    validacion_efos: null,
                    poliza_id: null,
                    total: 0,
                    subtotal: 0,
                    descuento: 0,
                    iva_trasladado: 0,
                    isr_retenido: 0,
                    iva_retenido: 0,
                    moneda: 'XXX',
                    tipo_cambio: 1,
                    related_docs: [
                      {
                        idDocumento: 'UUID-PPD-1',
                        numParcialidad: 1,
                        impSaldoAnt: 11600,
                        impPagado: 11600,
                        impSaldoInsoluto: 0,
                        monedaDr: 'MXN',
                        equivalenciaDr: 1,
                        traslados: [{ impuesto: '002', base: 10000, importe: 1600 }]
                      }
                    ],
                    tax_breakdown: null
                  }
                ],
                error: null
              };
            }
            if (table === 'tax_parameters') {
              return {
                data: [
                  { company_id: 'c_a', ejercicio: 2026, periodo: 10, coeficiente_utilidad: 0, perdidas_fiscales_pendientes: 0, pagos_provisionales_anteriores: 0, saldo_favor_iva_anterior: 0, tipo_cambio_dof_cierre: 0, ptu_pagada_ejercicio: 0 }
                ],
                error: null
              };
            }
            return { data: [], error: null };
          }
        };
        return builder;
      }
    };

    const rows = await fetchDespachoMonitorCloud(
      [compA, compB],
      fakeClient as unknown as Parameters<typeof fetchDespachoMonitorCloud>[1]
    );

    expect(rpcCalls).toHaveLength(2);
    expect(rpcCalls.map((r) => `${r.params.p_ejercicio}:${r.params.p_periodo}`).sort()).toEqual(['2025:12', '2026:10']);
    expect(selectedCols).toContain('related_docs');

    const rowA = rows.find((r) => r.companyId === 'c_a');
    const rowB = rows.find((r) => r.companyId === 'c_b');
    expect(rowA?.pendingCfdisCount).toBe(1);
    expect(rowA?.periodLockStatus).toBe('ABIERTO');
    expect(rowA?.ivaNetoAPagar).toBeCloseTo(1400, 2);
    expect(rowB?.pendingCfdisCount).toBe(0);
    expect(rowB?.monthCfdisCount).toBe(2);
    expect(rowB?.periodLockStatus).toBe('ABIERTO');
  });

  test('2. [INT-13] exportAllDeliverablesCsv emite Flujos_NIF_B2.csv, Cambios_Capital_NIF_B4.csv, Comparativo_Anual.csv y separa Antiguedad_Resumen vs Antiguedad_Top_Contrapartes', async () => {
    const company = makeCompany();
    const catalog: AccountWithBalance[] = getSeedAccountsForPreset('SAT_STANDARD').map((a) => ({
      ...a,
      id: `${company.id}_${a.code}`,
      companyId: company.id,
      initialBalance: 0,
      initialBalanceComputed: 0,
      periodCharges: 0,
      periodCredits: 0,
      finalBalance: 0
    }));
    const movs = [
      { account_id: `${company.id}_102-01-001`, cargo: 116_000, abono: 0, polizas: { company_id: company.id, ejercicio: 2026, periodo: 10 } },
      { account_id: `${company.id}_401-01-001`, cargo: 0, abono: 100_000, polizas: { company_id: company.id, ejercicio: 2026, periodo: 10 } },
      { account_id: `${company.id}_208-01-001`, cargo: 0, abono: 16_000, polizas: { company_id: company.id, ejercicio: 2026, periodo: 10 } }
    ];
    const reportsData = computeFinancialStatementsData(company, catalog, movs, 2026, 10);
    const extendedStatements = computeExtendedFinancialStatements({
      company,
      ejercicio: 2026,
      periodo: 10,
      currentTrialBalance: reportsData.trialBalance,
      previousTrialBalance: null
    });
    const agingData: CxcCxpAgingResponse = {
      companyId: company.id,
      asOfDate: '2026-10-31',
      cxcTotal: 5800,
      cxpTotal: 0,
      cxcBuckets: { '0_30': 0, '31_60': 5800, '61_90': 0, '90_PLUS': 0 },
      cxpBuckets: { '0_30': 0, '31_60': 0, '61_90': 0, '90_PLUS': 0 },
      cxcItems: [
        {
          cfdiId: 'cfdi_1',
          uuid: 'UUID-1',
          direction: 'EMITIDO',
          serieFolio: 'A-1',
          rfc: 'CLI010101AA1',
          nombre: 'Cliente Moroso SA',
          fecha: '2026-09-01',
          moneda: 'MXN',
          tipoCambio: 1,
          totalOriginalMxn: 5800,
          totalPagadoMxn: 0,
          saldoInsolutoMxn: 5800,
          daysPast: 45,
          bucket: '31_60',
          parcialidades: []
        }
      ],
      cxpItems: []
    };

    let capturedBlob: Blob | null = null;
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    const origDocument = globalThis.document;
    URL.createObjectURL = ((blob: Blob) => {
      capturedBlob = blob;
      return 'blob:r24';
    }) as typeof URL.createObjectURL;
    URL.revokeObjectURL = (() => {}) as typeof URL.revokeObjectURL;
    (globalThis as { document?: unknown }).document = {
      createElement: () => ({ click: () => {}, setAttribute: () => {} }),
      body: { appendChild: () => {}, removeChild: () => {} }
    };

    try {
      const ok = exportAllDeliverablesCsv({
        reportsData,
        fiscalData: null,
        extendedStatements,
        agingData,
        company,
        year: 2026,
        period: 10,
        formatVerticalPct: (a, b) => (b ? `${((a / b) * 100).toFixed(1)}%` : '0.0%'),
        includeNifAging: true,
        ratios: computeExecutiveFinancialRatios(reportsData)
      });
      expect(ok).toBe(true);
      const entries = unzipSync(new Uint8Array(await capturedBlob!.arrayBuffer()));
      const names = Object.keys(entries);
      expect(names).toContain('Flujos_NIF_B2.csv');
      expect(names).toContain('Cambios_Capital_NIF_B4.csv');
      expect(names).toContain('Comparativo_Anual.csv');
      expect(names).toContain('Antiguedad_Resumen.csv');
      expect(names).toContain('Antiguedad_Top_Contrapartes.csv');
      expect(names).not.toContain('Antiguedad_CxC_CxP.csv');

      const resumenCsv = strFromU8(entries['Antiguedad_Resumen.csv']!);
      const topCsv = strFromU8(entries['Antiguedad_Top_Contrapartes.csv']!);
      expect(resumenCsv).toContain('CxC Clientes');
      expect(resumenCsv).not.toContain('CLI010101AA1');
      expect(topCsv).toContain('CLI010101AA1');
      expect(topCsv).toContain('Cliente Moroso SA');
    } finally {
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
      (globalThis as { document?: unknown }).document = origDocument;
    }

    const hookSrc = readComponent('src/views/reportes/deliverables/useExecutiveDeliverables.ts');
    const modalSrc = readSrc('src/views/reportes/deliverables/ExecutiveDeliverablePackageModal.tsx');
    expect(hookSrc).toContain('isLoadingSecondary');
    expect(hookSrc).toContain('isErrorData = isErrorReports || partial');
    expect(hookSrc).toContain('exportBlocked = !reportsData || isErrorData || isLoadingSecondary');
    expect(hookSrc).toContain('(includeDia17 || includeCoverRatios) && fiscalUnavailable');
    expect(modalSrc).toContain('isDataReady={!d.exportBlocked}');
  });

  test('3. [INT-13] Estado de cuenta individual omite Amarre Balanza global, CxcCxpStatementView usa partyKey y print.css incluye table tbody th', () => {
    const singleGroup: CxcCxpPartyStatementGroup = {
      rfc: 'XEXX010101000',
      nombre: 'Foreign Vendor LLC',
      docCount: 1,
      maxDaysPast: 42,
      totalOriginalMxn: 10000,
      totalPagadoMxn: 4000,
      saldoInsolutoMxn: 6000,
      buckets: { '0_30': 0, '31_60': 6000, '61_90': 0, '90_PLUS': 0 },
      documents: [
        {
          cfdiId: 'c1',
          uuid: 'U1',
          direction: 'RECIBIDO',
          serieFolio: 'F-1',
          rfc: 'XEXX010101000',
          nombre: 'Foreign Vendor LLC',
          fecha: '2026-09-10',
          moneda: 'MXN',
          tipoCambio: 1,
          totalOriginalMxn: 10000,
          totalPagadoMxn: 4000,
          saldoInsolutoMxn: 6000,
          daysPast: 42,
          bucket: '31_60',
          parcialidades: []
        }
      ]
    };

    const individualHtml = buildCxcCxpStatementPdfHtml({
      companyName: 'Mi Empresa SA',
      companyRfc: 'EMP210101AB1',
      mode: 'CXP',
      asOfDate: '2026-10-31',
      groups: [singleGroup],
      amarre: { saldoBalanza: 50000, saldoCarteraPpd: 20000, diferencia: 30000, prefix: '201' }
    });
    expect(individualHtml).not.toContain('Amarre Balanza');
    expect(individualHtml).toContain('Pagado REP:');
    expect(individualHtml).toContain('31-60d:');

    const multiHtml = buildCxcCxpStatementPdfHtml({
      companyName: 'Mi Empresa SA',
      companyRfc: 'EMP210101AB1',
      mode: 'CXP',
      asOfDate: '2026-10-31',
      groups: [singleGroup, { ...singleGroup, nombre: 'Other Foreign Corp' }],
      amarre: { saldoBalanza: 50000, saldoCarteraPpd: 12000, diferencia: 38000, prefix: '201' },
      isIndividualExport: false
    });
    expect(multiHtml).toContain('Amarre Balanza 201:');

    const stmtSrc = readSrc('src/views/fiscal-bancos/CxcCxpStatementView.tsx');
    expect(stmtSrc).toContain('const partyKey = `${g.rfc}::${g.nombre}`;');
    expect(stmtSrc).toContain('<Fragment key={partyKey}>');
    expect(stmtSrc).toContain('expandedRfcs.has(partyKey)');

    const printCss = readSrc('src/styles/print.css');
    expect(printCss).toMatch(/table thead th,\s*table tbody th,\s*table td/);
  });

  test('4. [ALTA-2 & INT-14] Portal Cliente en Dashboard, workspaceId con organizationId y bloqueo Support Impersonation a BILLING_OPS', () => {
    const dashSrc = readView('src/views/DashboardView.tsx', 'TableroFinanciero');
    const dashHeaderSrc = readSrc('src/views/dashboard/DashboardHeaderBar.tsx');
    const portalSrc = readView('src/views/dashboard/DashboardClientPortalSection.tsx', 'IndicadoresFinancieros', 'AccesosCliente');
    expect(dashSrc).toContain('isReadOnlyClient ?');
    expect(dashSrc).toContain('<DashboardClientPortalSection');
    expect(dashHeaderSrc).toContain('isReadOnlyClient ?');
    expect(portalSrc).not.toContain('to="/add"');
    expect(portalSrc).not.toContain('to="/polizas"');
    expect(portalSrc).not.toContain('to="/cuentas"');
    expect(portalSrc).not.toContain('to="/ajustes"');
    expect(portalSrc).not.toContain('to="/despacho"');
    expect(portalSrc).toContain('to="/fiscal-bancos"');
    expect(portalSrc).toContain('to="/reportes"');

    const orgComp = { id: 'c_org', organizationId: 'org_despacho_99', userId: 'usr_12345678' };
    const ownComp = { id: 'c_own', organizationId: null, userId: 'usr_12345678' };
    const otherComp = { id: 'c_other', organizationId: 'org_otro_01', userId: 'usr_99999999' };
    const wsId = resolveWorkspaceIdForCompany(orgComp, 'ws_fallback');
    expect(wsId).toBe('org_despacho_99');
    expect(resolveWorkspaceIdForCompany(ownComp, 'ws_fallback')).toBe('ws_usr_1234');
    expect(resolveWorkspaceIdForCompany(null, 'ws_fallback')).toBe('ws_fallback');
    expect(filterCompaniesForWorkspace([orgComp, ownComp, otherComp], wsId, 'ws_fallback').map((c) => c.id)).toEqual(['c_org']);

    const authSrc = readView('src/context/AuthContext.tsx', 'useSesionVerificada.ts#useSesionVerificada');
    const companyCtxSrc = readView('src/context/CompanyContext.tsx', 'useSeleccionEmpresa.ts#useSeleccionEmpresa');
    const drawerSrc = readView('src/views/admin/SuperAdminCompanyDrawer.tsx', 'DetalleEmpresa', 'ResumenEmpresa');
    expect(authSrc).toContain('canUseSupportImpersonation');
    expect(authSrc).toContain("role === 'SUPERADMIN' || role === 'SUPPORT_READONLY'");
    expect(companyCtxSrc).toContain('canUseSupportImpersonation');
    expect(drawerSrc).toContain("const canUseSupportImpersonation = platformRole === 'SUPERADMIN' || platformRole === 'SUPPORT_READONLY';");
    expect(drawerSrc).toContain('{companyId && canUseSupportImpersonation && (');
  });

  test('5. [Quick Wins] Kbd omite inline-flex con hidden, AppShellTopHeaderPeriod navega entre años, Reportes/Inputs/Multi-RFC', () => {
    const hiddenKbd = renderToStaticMarkup(
      React.createElement(Kbd, { className: 'hidden sm:inline-flex', children: 'Ctrl+K' })
    );
    expect(hiddenKbd).toContain('class="items-center');
    expect(hiddenKbd).toContain('hidden sm:inline-flex');
    expect(hiddenKbd).not.toMatch(/class="[^"]*\binline-flex\b\s+items-center/);

    const visibleKbd = renderToStaticMarkup(React.createElement(Kbd, { children: 'F1' }));
    expect(visibleKbd).toContain('inline-flex items-center');

    const years = resolveAvailablePeriodYears(2026, 2026);
    expect(resolveTopHeaderPeriodStep(2026, 1, -1, years)).toEqual({ year: 2025, period: 12, useStepPeriod: false });
    expect(resolveTopHeaderPeriodStep(2022, 1, -1, years)).toBeNull();
    expect(resolveTopHeaderPeriodStep(2026, 13, 1, years)).toEqual({ year: 2027, period: 1, useStepPeriod: false });
    expect(resolveTopHeaderPeriodStep(2027, 13, 1, years)).toBeNull();
    const nextYears = resolveAvailablePeriodYears(2026, 2027);
    expect(resolveTopHeaderPeriodStep(2027, 13, 1, nextYears)).toEqual({ year: 2028, period: 1, useStepPeriod: false });
    expect(resolveTopHeaderPeriodStep(2028, 13, 1, nextYears)).toBeNull();

    expect(getEffectiveSatDepRate('COMPUTO_30', true)).toBe(50);
    expect(getEffectiveSatDepRate('COMPUTO_30', false)).toBe(30);

    const reportesSrc = readView('src/views/ReportesView.tsx', 'EstadoDeReportes', 'InformesContables');
    expect(reportesSrc).toContain("activeTab === 'ANUAL' && (");
    expect(reportesSrc).not.toContain("hidden={activeTab !== 'ANUAL'}");

    const inputsCardSrc = readComponent('src/views/reportes/DeclaracionAnualInputsCard.tsx');
    expect(inputsCardSrc).toContain('type="text"');
    expect(inputsCardSrc).toContain('inputMode="decimal"');
    expect(inputsCardSrc).toContain('sanitizeDecimalInput');
    expect(inputsCardSrc).toContain('text-right');
    expect(inputsCardSrc).toContain('disabled={isReadOnly || (!isDirty && !isSaving)}');

    expect(readSrc('src/views/ajustes/useAjustesBackups.ts')).toContain('setPendingRestore(null)');
    expect(readFiscalAction('useActivosFijos')).toContain('setConfirmDepPoliza(false)');
    expect(readSrc('src/views/fiscal-bancos/PapelDia17Tab.tsx')).toContain('setShowAllEfos(false)');
    expect(readSrc('src/views/fiscal-bancos/NominaImssTab.tsx')).toContain('setConfirmPoliza(false)');
    expect(readView('src/views/CatalogoCuentasView.tsx', 'CatalogoPrincipal')).toContain('setIsReclassifyOpen(false)');
    expect(readView('src/views/catalogo/ReclassifyAccountModal.tsx', 'Reclasificacion', 'useReclasificarMovimientos.ts#useReclasificarMovimientos')).toContain('prevCompanyIdRef');
    expect(readComponent('src/views/reportes/BalanzaTab.tsx')).toContain("setBalanzaSearch('')");
  });

  test('6. Invariantes de código: todos los archivos src/ modificados/creados <= 350 líneas y 0 `: any`', () => {
    const ownedSrc = [
      'src/lib/supabase/supabase-despacho-monitor-cloud.ts',
      'src/lib/supabase/supabase-despacho-monitor-cloud.helper.ts',
      'src/views/reportes/deliverables/useExecutiveDeliverables.ts',
      'src/views/reportes/deliverables/ExecutiveDeliverablePackageModal.tsx',
      'src/views/reportes/deliverables/deliverableCsvExport.ts',
      'src/views/reportes/deliverables/deliverableCsvNifHelpers.ts',
      'src/views/fiscal-bancos/CxcCxpTab.tsx',
      'src/views/fiscal-bancos/CxcCxpExport.ts',
      'src/views/fiscal-bancos/CxcCxpStatementView.tsx',
      'src/views/fiscal-bancos/useActivosFijos.ts',
      'src/views/fiscal-bancos/PapelDia17Tab.tsx',
      'src/views/fiscal-bancos/NominaImssTab.tsx',
      'src/views/DashboardView.tsx',
      'src/views/dashboard/DashboardHeaderBar.tsx',
      'src/views/dashboard/DashboardClientPortalSection.tsx',
      'src/views/ajustes/AjustesEquipoTab.tsx',
      'src/views/ajustes/ajustesEquipoHelpers.ts',
      'src/views/ajustes/useAjustesBackups.ts',
      'src/context/AuthContext.tsx',
      'src/context/CompanyContext.tsx',
      'src/views/admin/SuperAdminCompanyDrawer.tsx',
      'src/components/ui/Kbd.tsx',
      'src/views/ReportesView.tsx',
      'src/views/reportes/BalanzaTab.tsx',
      'src/views/reportes/DeclaracionAnualInputsCard.tsx',
      'src/components/shell/AppShellTopHeaderPeriod.tsx',
      'src/views/CatalogoCuentasView.tsx',
      'src/views/catalogo/ReclassifyAccountModal.tsx'
    ];
    comprobarFuentes(ownedSrc, readSrc);
  });
});
