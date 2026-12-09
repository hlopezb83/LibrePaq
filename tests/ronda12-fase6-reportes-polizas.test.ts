import './setup-test-db';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { strToU8, zipSync } from 'fflate';
import { api } from '../src/server/api';
import {
  createCompanyRecord,
  createPolizaTransaction,
  deleteCompanyRecord,
  getAccounts,
  getAccountLedger,
  initDatabase
} from '../src/server/db';
import { computeTrialBalance } from '../src/server/repositories/trial-balance.repo';
import { getSeedAccountsForPreset } from '../src/shared/catalogs/base-accounts.seed';
import { getLastDateForPeriod } from '../src/shared/date-utils';
import { analyzeAsambleaTraspaso } from '../src/shared/engine/asamblea-traspaso.engine';
import { computeExtendedFinancialStatements } from '../src/shared/engine/extended-statements.engine';
import { computeFinancialStatementsData } from '../src/shared/engine/financial-reports.engine';
import { computeTrialBalanceTotals } from '../src/shared/engine/financial-reports-rollup';
import { buildInversePolizaDraft } from '../src/shared/engine/poliza-productivity';
import type { AccountWithBalance, Company, FinancialStatementsResponse, Poliza } from '../src/shared/types';
import type { AnnualTaxSummaryResponse } from '../src/shared/types/annual-tax.types';
import { buildEstadoResultadosSheetData } from '../src/lib/excel-deliverable-sheets';
import { computeDossierBankReconSummary, buildTopCounterpartyAging } from '../src/lib/excel-bancarios-cxc-sheets';
import { buildPolizaImportPreview } from '../src/lib/services/poliza-import-parser';
import { validatePolizaTemplateDraft } from '../src/views/polizas/polizaTemplateHelpers';
import { buildAuxiliarAccountBlocks, formatAuxiliarDateRangeSuffix } from '../src/views/reportes/auxiliaresRangeBuilder';
import { exportActiveReportCsv } from '../src/views/reportes/reportesCsvExport';

const createdCompanyIds: string[] = [];

const BASE_COMPANY: Company = {
  id: 'comp_r12_f6',
  name: 'EMPRESA RONDA 12 FASE 6 S.A. DE C.V.',
  rfc: 'ERF260101AA1',
  regimenFiscal: '601 - General de Ley Personas Morales',
  codigoPostal: '06600',
  maskFormat: 'XXX-XX-XXX',
  currentYear: 2026,
  currentPeriod: 1,
  createdAt: '2026-01-01T00:00:00.000Z'
};

function makeCatalog(companyId = BASE_COMPANY.id): AccountWithBalance[] {
  return getSeedAccountsForPreset('SAT_STANDARD').map((a) => ({
    ...a,
    id: `${companyId}_${a.code}`,
    companyId,
    initialBalance: 0,
    initialBalanceComputed: 0,
    periodCharges: 0,
    periodCredits: 0,
    finalBalance: 0
  }));
}

function makeMinimalXlsx(rows: Array<Array<string | number>>): ArrayBuffer {
  const colName = (idx: number) => String.fromCharCode(65 + idx);
  const rowsXml = rows
    .map((row, rIdx) => {
      const cellsXml = row
        .map((val, cIdx) => {
          const ref = `${colName(cIdx)}${rIdx + 1}`;
          if (typeof val === 'number') {
            return `<c r="${ref}"><v>${val}</v></c>`;
          }
          const escaped = String(val).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
          return `<c r="${ref}" t="inlineStr"><is><t>${escaped}</t></is></c>`;
        })
        .join('');
      return `<row r="${rIdx + 1}">${cellsXml}</row>`;
    })
    .join('');

  const sheetXml = `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowsXml}</sheetData></worksheet>`;
  const zipped = zipSync({ 'xl/worksheets/sheet1.xml': strToU8(sheetXml) });
  return zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength) as ArrayBuffer;
}

describe('Ronda 12 Fase 6 — EEFF NIF, Asamblea 305, Auxiliares, Pólizas, Dossier y Rollup', () => {
  beforeAll(() => {
    initDatabase();
  });

  afterAll(() => {
    for (const cid of createdCompanyIds) {
      try {
        deleteCompanyRecord(cid);
      } catch {
        // ignore cleanup
      }
    }
  });

  test('1. [Bug 1] 305-01-001 persiste tras cierre formal en Enero siguiente, Asamblea ignora dividendos 301-02 y NIF B-4 no fabrica movimientos', () => {
    const catalog = makeCatalog().map((a) => {
      if (a.code === '102-01-001') return { ...a, initialBalance: 100_000 };
      if (a.code === '301-01-001') return { ...a, initialBalance: 100_000 };
      return a;
    });

    // 2025 cerrado formalmente (+50k a 305-01-001) + 2026 Enero traspaso Asamblea 305 -> 301-02 + venta 2026 (+20k)
    const movs2025Closed = [
      { account_id: `${BASE_COMPANY.id}_102-01-001`, cargo: 50_000, abono: 0, polizas: { company_id: BASE_COMPANY.id, ejercicio: 2025, periodo: 6 } },
      { account_id: `${BASE_COMPANY.id}_401-01-001`, cargo: 0, abono: 50_000, polizas: { company_id: BASE_COMPANY.id, ejercicio: 2025, periodo: 6 } },
      { account_id: `${BASE_COMPANY.id}_401-01-001`, cargo: 50_000, abono: 0, polizas: { company_id: BASE_COMPANY.id, ejercicio: 2025, periodo: 13, origin: 'CIERRE_ANUAL' } },
      { account_id: `${BASE_COMPANY.id}_305-01-001`, cargo: 0, abono: 50_000, polizas: { company_id: BASE_COMPANY.id, ejercicio: 2025, periodo: 13, origin: 'CIERRE_ANUAL' } }
    ];

    const fsJanBeforeAsamblea = computeFinancialStatementsData(BASE_COMPANY, catalog, movs2025Closed, 2026, 1);
    const acc305Before = fsJanBeforeAsamblea.trialBalance.find((a) => a.code === '305-01-001');
    const acc30102Before = fsJanBeforeAsamblea.trialBalance.find((a) => a.code === '301-02-001');
    expect(acc305Before?.initialBalanceComputed).toBe(50_000);
    expect(acc305Before?.finalBalance).toBe(50_000);
    expect(acc30102Before?.finalBalance).toBe(0);
    expect(fsJanBeforeAsamblea.balanceSheet.isBalanced).toBe(true);

    // Póliza de dividendos sobre 301-02-001 NO bloquea Asamblea; solo póliza que toque 305-* bloquea
    const acc30102 = catalog.find((a) => a.code === '301-02-001')!;
    const acc102 = catalog.find((a) => a.code === '102-01-001')!;
    const dividendPoliza: Poliza = {
      id: 'pol_div_301',
      companyId: BASE_COMPANY.id,
      ejercicio: 2026,
      periodo: 1,
      tipo: 'EGRESO',
      folio: 1,
      fecha: '2026-01-10',
      concepto: 'Pago de dividendos decretados',
      origin: 'MANUAL',
      cfdiUuid: null,
      totalCargos: 10_000,
      totalAbonos: 10_000,
      isBalanced: true,
      createdAt: '2026-01-10T00:00:00.000Z',
      movements: [
        { id: 'md1', polizaId: 'pol_div_301', accountId: acc30102.id, accountCode: acc30102.code, accountName: acc30102.name, referencia: 'DIV', concepto: 'Dividendos', cargo: 10_000, abono: 0, cfdiUuid: null },
        { id: 'md2', polizaId: 'pol_div_301', accountId: acc102.id, accountCode: acc102.code, accountName: acc102.name, referencia: 'DIV', concepto: 'Banco', cargo: 0, abono: 10_000, cfdiUuid: null }
      ]
    };
    const asambleaOk = analyzeAsambleaTraspaso({
      companyId: BASE_COMPANY.id,
      ejercicio: 2026,
      periodo: 1,
      accounts: fsJanBeforeAsamblea.trialBalance,
      polizasInYear: [dividendPoliza]
    });
    expect(asambleaOk.hasExistingManualPoliza).toBe(false);
    expect(asambleaOk.canGenerate).toBe(true);
    expect(asambleaOk.saldo305).toBe(50_000);

    // Con traspaso formal 305 -> 301-02 y utilidad 2026 de 20k: NIF B-4 (single-year y comparativo) sin movimientos fantasma
    const movsAfterAsamblea = [
      ...movs2025Closed,
      { account_id: `${BASE_COMPANY.id}_305-01-001`, cargo: 50_000, abono: 0, polizas: { company_id: BASE_COMPANY.id, ejercicio: 2026, periodo: 1 } },
      { account_id: `${BASE_COMPANY.id}_301-02-001`, cargo: 0, abono: 50_000, polizas: { company_id: BASE_COMPANY.id, ejercicio: 2026, periodo: 1 } },
      { account_id: `${BASE_COMPANY.id}_102-01-001`, cargo: 20_000, abono: 0, polizas: { company_id: BASE_COMPANY.id, ejercicio: 2026, periodo: 2 } },
      { account_id: `${BASE_COMPANY.id}_401-01-001`, cargo: 0, abono: 20_000, polizas: { company_id: BASE_COMPANY.id, ejercicio: 2026, periodo: 2 } }
    ];
    const fsJan = computeFinancialStatementsData(BASE_COMPANY, catalog, movsAfterAsamblea, 2026, 1);
    const extJan = computeExtendedFinancialStatements({
      company: BASE_COMPANY,
      ejercicio: 2026,
      periodo: 1,
      currentTrialBalance: fsJan.trialBalance
    });
    expect(extJan.equityChanges.isBalanced).toBe(true);
    expect(extJan.equityChanges.rows.some((r) => r.id === 'carryforward')).toBe(true);
    expect(extJan.equityChanges.rows.some((r) => r.id === 'resultados-acum')).toBe(false);
    expect(extJan.equityChanges.rows.find((r) => r.id === 'net-income')?.resultadoEjercicio ?? 0).toBe(0);

    const fsFeb = computeFinancialStatementsData(BASE_COMPANY, catalog, movsAfterAsamblea, 2026, 2);
    const extFeb = computeExtendedFinancialStatements({
      company: BASE_COMPANY,
      ejercicio: 2026,
      periodo: 2,
      currentTrialBalance: fsFeb.trialBalance
    });
    expect(extFeb.equityChanges.isBalanced).toBe(true);
    expect(extFeb.equityChanges.rows.some((r) => r.id === 'resultados-acum')).toBe(false);
    expect(extFeb.equityChanges.rows.find((r) => r.id === 'net-income')?.resultadoEjercicio).toBe(20_000);

    // Verificar paridad en SQLite computeTrialBalance
    const comp = createCompanyRecord({ name: 'R12 305 SQLite SA', rfc: 'R12260101AA1', regimenFiscal: '601', codigoPostal: '06600', currentYear: 2026, currentPeriod: 1 });
    createdCompanyIds.push(comp.id);
    const dbAccs = getAccounts(comp.id);
    const db102 = dbAccs.find((a) => a.code === '102-01-001')!;
    const db401 = dbAccs.find((a) => a.code === '401-01-001')!;
    const db305 = dbAccs.find((a) => a.code === '305-01-001')!;
    createPolizaTransaction({
      companyId: comp.id, ejercicio: 2025, periodo: 12, tipo: 'INGRESO', fecha: '2025-12-10', concepto: 'Venta 2025', cfdiUuid: null, origin: 'MANUAL',
      movements: [{ accountId: db102.id, cargo: 40_000, abono: 0 }, { accountId: db401.id, cargo: 0, abono: 40_000 }]
    });
    createPolizaTransaction({
      companyId: comp.id, ejercicio: 2025, periodo: 13, tipo: 'DIARIO', fecha: '2025-12-31', concepto: 'Cierre 2025', cfdiUuid: null, origin: 'MANUAL',
      movements: [{ accountId: db401.id, cargo: 40_000, abono: 0 }, { accountId: db305.id, cargo: 0, abono: 40_000 }]
    });
    const tb2026 = computeTrialBalance(comp.id, 2026, 1);
    expect(tb2026.find((a) => a.code === '305-01-001')?.initialBalanceComputed).toBe(40_000);
    expect(tb2026.find((a) => a.code === '305-01-001')?.finalBalance).toBe(40_000);
  });

  test('2. [Bug 2] AuxiliaresDiarioTab acumula pre-rango en Saldo Inicial, formatea dateFrom/dateTo y SQLite excluye ORDEN', () => {
    const accountsStart = makeCatalog().map((a) =>
      a.code === '102-01-001' ? { ...a, initialBalanceComputed: 1_000 } : a
    );
    const acc102 = accountsStart.find((a) => a.code === '102-01-001')!;
    const acc401 = accountsStart.find((a) => a.code === '401-01-001')!;
    const makePol = (id: string, folio: number, fecha: string, monto: number): Poliza => ({
      id, companyId: BASE_COMPANY.id, ejercicio: 2026, periodo: 10, tipo: 'INGRESO', folio, fecha, concepto: `Pol ${folio}`, origin: 'MANUAL', cfdiUuid: null, totalCargos: monto, totalAbonos: monto, isBalanced: true, createdAt: fecha,
      movements: [
        { id: `${id}_1`, polizaId: id, accountId: acc102.id, accountCode: acc102.code, accountName: acc102.name, referencia: 'R1', concepto: 'Banco', cargo: monto, abono: 0, cfdiUuid: null },
        { id: `${id}_2`, polizaId: id, accountId: acc401.id, accountCode: acc401.code, accountName: acc401.name, referencia: 'R1', concepto: 'Ventas', cargo: 0, abono: monto, cfdiUuid: null }
      ]
    });

    const blocks = buildAuxiliarAccountBlocks({
      accountsStart,
      polizas: [
        makePol('p1', 1, '2026-10-05', 500),
        makePol('p2', 2, '2026-10-15', 300),
        makePol('p3', 3, '2026-10-25', 200)
      ],
      codeFrom: '102-01-001',
      codeTo: '102-01-001',
      onlyWithActivity: true,
      dateFrom: '2026-10-10',
      dateTo: '2026-10-20'
    });
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.initialBalance).toBe(1_500);
    expect(blocks[0]?.entries).toHaveLength(1);
    expect(blocks[0]?.entries[0]?.cargo).toBe(300);
    expect(blocks[0]?.entries[0]?.runningBalance).toBe(1_800);
    expect(blocks[0]?.finalBalance).toBe(1_800);
    expect(formatAuxiliarDateRangeSuffix('2026-10-10', '2026-10-20')).toContain('2026-10-10');
    expect(formatAuxiliarDateRangeSuffix('2026-10-10', '2026-10-20')).toContain('2026-10-20');

    // SQLite ledger parity: ORDEN no contamina acumuladoras
    const compId = createdCompanyIds[0]!;
    const accs = getAccounts(compId);
    const root100 = accs.find((a) => a.code === '100-00-000');
    if (root100) {
      const ledger = getAccountLedger(compId, root100.id, 2025, 12);
      expect(ledger?.entries.some((e) => e.accountCode.startsWith('8'))).toBe(false);
    }
  });

  test('3. [Bug 3] SQLite PUT /api/polizas/:id acepta fallback companyId cuando falta en body y rechaza empresa distinta con 403', async () => {
    const comp = createCompanyRecord({
      name: 'Put Poliza Test SA',
      rfc: 'PPT260101AA1',
      regimenFiscal: '601',
      codigoPostal: '06600',
      currentYear: 2026,
      currentPeriod: 10
    });
    createdCompanyIds.push(comp.id);
    const accs = getAccounts(comp.id);
    const b102 = accs.find((a) => a.code === '102-01-001')!;
    const v401 = accs.find((a) => a.code === '401-01-001')!;

    const created = createPolizaTransaction({
      companyId: comp.id,
      ejercicio: 2026,
      periodo: 10,
      tipo: 'INGRESO',
      fecha: '2026-10-10',
      concepto: 'Original',
      cfdiUuid: null,
      origin: 'MANUAL',
      movements: [
        { accountId: b102.id, cargo: 1000, abono: 0 },
        { accountId: v401.id, cargo: 0, abono: 1000 }
      ]
    });

    // Sin companyId en body -> ya no devuelve 403 (fallback a row.company_id)
    const okNoCid = await api.request(`/api/polizas/${created.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tipo: 'INGRESO',
        fecha: '2026-10-10',
        concepto: 'Actualizada sin companyId',
        movements: [
          { accountId: b102.id, cargo: 1200, abono: 0 },
          { accountId: v401.id, cargo: 0, abono: 1200 }
        ]
      })
    });
    expect(okNoCid.status).toBe(200);

    // Con companyId distinto -> sigue bloqueando 403
    const deniedWrongCid = await api.request(`/api/polizas/${created.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        companyId: 'comp_other_999',
        tipo: 'INGRESO',
        fecha: '2026-10-10',
        concepto: 'Intento cruce',
        movements: [
          { accountId: b102.id, cargo: 1200, abono: 0 },
          { accountId: v401.id, cargo: 0, abono: 1200 }
        ]
      })
    });
    expect(deniedWrongCid.status).toBe(403);
  });

  test('4. [Bug 4] P13 MoM muestra N/A — Cierre, hideZeroAccounts retiene filas con Mes Ant., CSV ER incluye MoM/Segmento y PM_RESICO omite CU', () => {
    const catalog = makeCatalog();
    const acc401 = catalog.find((a) => a.code === '401-01-001')!;
    const prevEr: FinancialStatementsResponse['incomeStatement'] = {
      ingresos: [{ ...acc401, periodCredits: 25_000, periodCharges: 0, finalBalance: 25_000 }],
      totalIngresos: 25_000,
      costos: [],
      totalCostos: 0,
      utilidadBruta: 25_000,
      gastos: [],
      totalGastos: 0,
      utilidadOperativa: 25_000,
      utilidadNeta: 25_000,
      periodTotals: {
        totalIngresos: 25_000, totalCostos: 0, utilidadBruta: 25_000, totalGastos: 0,
        utilidadOperativa: 25_000, totalRifProductos: 0, totalRifGastos: 0, rifNeto: 0,
        utilidadAntesImpuestos: 25_000, totalIsr: 0, utilidadNeta: 25_000
      }
    };
    const currReports: FinancialStatementsResponse = {
      company: BASE_COMPANY,
      ejercicio: 2026,
      periodo: 13,
      trialBalance: [],
      totals: { initialDeudor: 0, initialAcreedor: 0, totalCargos: 0, totalAbonos: 0, finalDeudor: 0, finalAcreedor: 0 },
      incomeStatement: {
        ingresos: [{ ...acc401, periodCredits: 0, periodCharges: 0, finalBalance: 0 }],
        totalIngresos: 0,
        costos: [],
        totalCostos: 0,
        utilidadBruta: 0,
        gastos: [],
        totalGastos: 0,
        utilidadOperativa: 0,
        utilidadNeta: 0,
        periodTotals: {
          totalIngresos: 0, totalCostos: 0, utilidadBruta: 0, totalGastos: 0,
          utilidadOperativa: 0, totalRifProductos: 0, totalRifGastos: 0, rifNeto: 0,
          utilidadAntesImpuestos: 0, totalIsr: 0, utilidadNeta: 0
        }
      },
      balanceSheet: {
        activos: [], totalActivo: 0, pasivos: [], totalPasivo: 0, capital: [],
        totalCapitalBase: 0, utilidadEjercicio: 0, totalPasivoMasCapital: 0, isBalanced: true
      }
    };

    const sheet = buildEstadoResultadosSheetData(
      currReports, BASE_COMPANY, 2026, 13, 'Cierre',
      (a, b) => (!b ? '0.0%' : `${((a / b) * 100).toFixed(1)}%`),
      true,
      prevEr
    );
    const dataRows = sheet.slice(5);
    const row401 = dataRows.find((r) => (r[1] as { value?: unknown })?.value === '401-01-001');
    expect(row401).toBeDefined();
    expect((row401?.[6] as { value?: unknown })?.value).toBe('N/A — Cierre');

    // CSV captures Segmento + Mes Ant. + MoM % and omits CU for PM_RESICO
    const capturedDownloads: Array<{ filename: string; headers: string[]; rows: unknown[][] }> = [];
    const origBlob = globalThis.Blob;
    const origDoc = (globalThis as Record<string, unknown>).document;
    const origUrl = globalThis.URL;
    try {
      (globalThis as Record<string, unknown>).document = {
        createElement: () => ({ set href(_v: string) {}, set download(f: string) { capturedDownloads.push({ filename: f, headers: [], rows: [] }); }, click() {} })
      };
      // Use direct mock for downloadBlobFile via Blob inspection
      let lastCsvText = '';
      globalThis.Blob = class MockBlob {
        constructor(parts: BlobPart[]) {
          lastCsvText = parts.map((p) => String(p)).join('');
        }
      } as unknown as typeof Blob;
      (globalThis as Record<string, unknown>).URL = { createObjectURL: () => 'blob:test', revokeObjectURL: () => {} };

      exportActiveReportCsv({
        activeTab: 'RESULTADOS',
        data: currReports,
        prevMonthIncomeStatement: prevEr,
        segmentLabel: 'NTE — Norte'
      });
      expect(lastCsvText).toContain('NTE — Norte');
      expect(lastCsvText).toContain('Mes Ant. MXN');
      expect(lastCsvText).toContain('N/A — Cierre');

      const pmResicoAnnual = {
        company: BASE_COMPANY,
        ejercicio: 2026,
        reconciliation: {
          utilidadContable: 100_000, ingresosFiscalesNoContables: 0, deduccionesContablesNoFiscales: 0,
          deduccionesFiscalesNoContables: 0, utilidadFiscalAntesPtu: 100_000, ptuPagadaEjercicio: 0,
          utilidadFiscal: 100_000, perdidasFiscalesAplicadas: 0, resultadoFiscal: 100_000
        },
        inflation: { promedioCreditos: 0, promedioDeudas: 0, tipo: 'NEUTRO', ajusteAcumulable: 0, ajusteDeducible: 0 },
        determination: {
          tipoRegimenAnual: 'PM_RESICO', ingresosNominales: 200_000, tasaAplicablePct: 30,
          isrAnualCausado: 30_000, pagosProvisionalesEfectuados: 0, isrRetenidoAcreditable: 0,
          isrAnualCargoFavor: 30_000, isrACargo: 30_000, isrAFavor: 0, ptuPorPagar10Pct: 10_000,
          nuevoCoeficienteUtilidad: 0.25, cucaFinal: 0, cufinFinal: 0
        }
      } as unknown as AnnualTaxSummaryResponse;
      exportActiveReportCsv({ activeTab: 'ANUAL', data: currReports, annualTaxData: pmResicoAnnual });
      expect(lastCsvText).not.toContain('Nuevo Coeficiente de Utilidad');
    } finally {
      globalThis.Blob = origBlob;
      (globalThis as Record<string, unknown>).document = origDoc;
      globalThis.URL = origUrl;
    }

    expect(getLastDateForPeriod(2024, 2)).toBe('2024-02-29');
    expect(getLastDateForPeriod(2026, 2)).toBe('2026-02-28');
    expect(buildTopCounterpartyAging([], 15)).toEqual([]);
    const reconSummary = computeDossierBankReconSummary({
      account: { id: 'b1', companyId: BASE_COMPANY.id, code: '102-01-001', name: 'Banco', parentCode: null, type: 'ACTIVO', nature: 'DEUDORA', level: 3, isAffectable: true, satGroupCode: '102.01', currency: 'MXN', initialBalance: 0, initialBalanceComputed: 0, periodCharges: 0, periodCredits: 0, finalBalance: 1000 },
      ejercicio: 2026, periodo: 2, statementLines: [], bookMovements: [],
      summary: { saldoInicialLibros: 0, saldoFinalLibros: 1000, totalDepositosBanco: 0, totalRetirosBanco: 0, saldoBancoCierre: 900, movimientosConciliados: 0, movimientosPendientesBanco: 0, movimientosPendientesLibros: 0 }
    });
    expect(reconSummary.diferenciaCuadre).toBe(-100);
  });

  test('5. [Bug 5] Inversa copia segmento+8 campos, Importador XLSX serial/validaciones/Concepto Poliza y Plantillas validan cuadre/pct', () => {
    const inv = buildInversePolizaDraft({
      id: 'pol_src',
      companyId: BASE_COMPANY.id,
      tipo: 'EGRESO',
      folio: 9,
      fecha: '2026-10-15',
      ejercicio: 2026,
      periodo: 10,
      concepto: 'Pago proveedor',
      cfdiUuid: null,
      origin: 'MANUAL',
      totalCargos: 1000,
      totalAbonos: 1000,
      isBalanced: true,
      createdAt: '2026-10-15T00:00:00Z',
      movements: [
        {
          id: 'm1', polizaId: 'pol_src', accountId: 'a1', accountCode: '201-01-001', accountName: 'Proveedores',
          referencia: 'F-9', concepto: 'Prov', cargo: 1000, abono: 0, cfdiUuid: null, businessSegmentId: 'seg_sur'
        },
        {
          id: 'm2', polizaId: 'pol_src', accountId: 'a2', accountCode: '102-01-001', accountName: 'BBVA',
          referencia: 'F-9', concepto: 'SPEI', cargo: 0, abono: 1000, cfdiUuid: null,
          businessSegmentId: 'seg_sur', paymentMethodSat: '03', bankCodeOri: '012', accountOri: '012180001',
          bankCodeDest: '002', accountDest: '002180002', beneficiaryName: 'Proveedor SA', beneficiaryRfc: 'PRO010101AA1', chequeNum: 'CH-1'
        }
      ]
    });
    expect(inv.movements[0]?.businessSegmentId).toBe('seg_sur');
    expect(inv.movements[1]?.paymentMethodSat).toBe('03');
    expect(inv.movements[1]?.bankCodeOri).toBe('012');
    expect(inv.movements[1]?.chequeNum).toBe('CH-1');
    expect(inv.movements[1]?.beneficiaryRfc).toBe('PRO010101AA1');

    // Importador XLSX con fecha serial Excel (46037 = 2026-01-15) + Concepto Partida antes que Concepto Poliza
    const affectable = makeCatalog().filter((a) => a.isAffectable);
    const xlsxBuf = makeMinimalXlsx([
      ['Fecha', 'Tipo', 'Folio', 'Concepto Partida', 'Concepto Poliza', 'Cuenta', 'Cargo', 'Abono'],
      [46037, 'EGRESO', '1', 'Honorarios detalle', 'Pago Renta Enero', '601-01-003', 1000, 0],
      [46037, 'EGRESO', '1', 'Salida BBVA', 'Pago Renta Enero', '102-01-001', 0, 1000],
      ['2026-02-30', 'EGRESO', '1', 'Fecha imposible', 'Póliza inválida', '601-01-003', 500, 0],
      ['2026-02-30', 'EGRESO', '1', 'Fecha imposible', 'Póliza inválida', '102-01-001', 0, 500],
      ['2026-03-05', 'DIARIO', '2', 'Una partida', 'Solo 1 fila', '601-01-003', 100, 100]
    ]);
    const preview = buildPolizaImportPreview({
      fileName: 'lote.xlsx',
      arrayBuffer: xlsxBuf,
      affectableAccounts: affectable,
      lockedPeriods: new Set()
    });
    expect(preview.polizas[0]?.fecha).toBe('2026-01-15');
    expect(preview.polizas[0]?.concepto).toBe('Pago Renta Enero');
    expect(preview.polizas[0]?.canImport).toBe(true);
    expect(preview.polizas[1]?.canImport).toBe(false);
    expect(preview.polizas[1]?.errors.some((e) => e.includes('Fecha inválida'))).toBe(true);
    expect(preview.polizas[2]?.canImport).toBe(false);
    expect(preview.polizas[2]?.errors.some((e) => e.includes('Mínimo 2 partidas'))).toBe(true);
    expect(preview.polizas[2]?.errors.some((e) => e.includes('simultáneos'))).toBe(true);
    expect(preview.globalWarnings.some((w) => w.includes('Folio duplicado "1"'))).toBe(true);

    // Validación de pre-pólizas: porcentajes y cuentas faltantes
    const missingCheck = validatePolizaTemplateDraft({
      name: 'Renta',
      rows: [
        { accountCode: '999-99-999', cargoFixed: 100, abonoFixed: 0 },
        { accountCode: '102-01-001', cargoFixed: 0, abonoFixed: 100 }
      ],
      affectableAccounts: affectable
    });
    expect(missingCheck.isValid).toBe(false);
    expect(missingCheck.missingAccountCodes).toEqual(['999-99-999']);

    const pctOk = validatePolizaTemplateDraft({
      name: 'Distribución %',
      rows: [
        { accountCode: '601-01-003', cargoPct: 60, abonoPct: 0 },
        { accountCode: '601-01-001', cargoPct: 40, abonoPct: 0 },
        { accountCode: '102-01-001', cargoPct: 0, abonoPct: 100 }
      ],
      affectableAccounts: affectable
    });
    expect(pctOk.isValid).toBe(true);
    expect(pctOk.usesPct).toBe(true);
  });

  test('6. [Bug 6] computeTrialBalanceTotals incluye cuentas raíz huérfanas cuyo parentCode no existe', () => {
    const base = makeCatalog()[0]!;
    const orphanAccounts: AccountWithBalance[] = [
      { ...base, id: 'o1', code: '150-01-001', parentCode: '150-00-000', type: 'ACTIVO', nature: 'DEUDORA', level: 3, isAffectable: true, initialBalanceComputed: 5_000, periodCharges: 2_000, periodCredits: 0, finalBalance: 7_000 },
      { ...base, id: 'o2', code: '301-01-001', parentCode: '300-00-000', type: 'CAPITAL', nature: 'ACREEDORA', level: 3, isAffectable: true, initialBalanceComputed: 5_000, periodCharges: 0, periodCredits: 2_000, finalBalance: 7_000 }
    ];
    const totals = computeTrialBalanceTotals(orphanAccounts);
    expect(totals.initialDeudor).toBe(5_000);
    expect(totals.initialAcreedor).toBe(5_000);
    expect(totals.totalCargos).toBe(2_000);
    expect(totals.totalAbonos).toBe(2_000);
    expect(totals.finalDeudor).toBe(7_000);
    expect(totals.finalAcreedor).toBe(7_000);
  });
});
