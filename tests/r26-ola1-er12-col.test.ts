import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ToastProvider } from '../src/context/ToastContext';
import { buildEr12ColSheetData } from '../src/lib/excel-er12-sheet';
import type { DeliverableBrandingConfig } from '../src/lib/supabase/supabase-deliverables-branding';
import {
  buildIncomeStatement12ColCsv,
  computeMonthlyIncomeStatement12Col
} from '../src/shared/engine/income-statement-12m.engine';
import type { AccountWithBalance, Company, FinancialStatementsResponse, Poliza } from '../src/shared/types';
import { EstadoResultados12ColView } from '../src/views/reportes/EstadoResultados12ColView';
import { EstadoResultadosTab } from '../src/views/reportes/EstadoResultadosTab';
import { fmtPct, fmtVarPct, signedMes, signedYtd } from '../src/views/reportes/estadoResultadosHelpers';

const COMPANY: Company = {
  id: 'comp_er12_test',
  name: 'INDUSTRIAL DEL NORTE S.A. DE C.V.',
  rfc: 'IDN260101XY9',
  regimenFiscal: '601 - General de Ley Personas Morales',
  codigoPostal: '64000',
  maskFormat: 'XXX-XX-XXX',
  currentYear: 2026,
  currentPeriod: 12,
  createdAt: '2026-01-01T00:00:00.000Z'
};

const BRANDING: DeliverableBrandingConfig = {
  firmName: 'DESPACHO ALFA CONTADORES S.C.',
  preparerName: 'L.C. Ana Torres',
  auditorName: 'C.P.C. Luis Méndez',
  auditorCedula: 'Céd. Prof. 9988776',
  legalRepName: 'Lic. Jorge Garza',
  legalRepTitle: 'Director General',
  issuanceCity: 'Monterrey, N.L.',
  logoDataUrl: '',
  accountantNotes: ''
};

function makeAcc(
  overrides: Partial<AccountWithBalance> & Pick<AccountWithBalance, 'id' | 'code' | 'name' | 'type' | 'nature'>
): AccountWithBalance {
  return {
    companyId: COMPANY.id,
    parentCode: null,
    level: 3,
    isAffectable: true,
    satGroupCode: overrides.code.slice(0, 3) + '.01',
    currency: 'MXN',
    initialBalance: 0,
    initialBalanceComputed: 0,
    periodCharges: 0,
    periodCredits: 0,
    finalBalance: 0,
    ...overrides
  };
}

function makePoliza(
  id: string,
  periodo: number,
  movements: Array<{ accountId: string; cargo: number; abono: number; businessSegmentId?: string | null }>,
  options?: { ejercicio?: number; origin?: Poliza['origin'] }
): Poliza {
  return {
    id,
    companyId: COMPANY.id,
    tipo: 'DIARIO',
    folio: Number(id.replace(/\D/g, '')) || 1,
    fecha: `${options?.ejercicio ?? 2026}-${String(Math.min(periodo, 12)).padStart(2, '0')}-15`,
    ejercicio: options?.ejercicio ?? 2026,
    periodo,
    concepto: `Póliza ${id}`,
    cfdiUuid: null,
    origin: options?.origin ?? 'MANUAL',
    totalCargos: movements.reduce((s, m) => s + m.cargo, 0),
    totalAbonos: movements.reduce((s, m) => s + m.abono, 0),
    isBalanced: true,
    createdAt: '2026-01-15T00:00:00.000Z',
    movements: movements.map((m, idx) => ({
      id: `${id}_m${idx}`,
      polizaId: id,
      accountId: m.accountId,
      accountCode: '',
      accountName: '',
      referencia: '',
      concepto: `Mov ${idx}`,
      cargo: m.cargo,
      abono: m.abono,
      cfdiUuid: null,
      businessSegmentId: m.businessSegmentId ?? null
    }))
  };
}

const ACCOUNTS: AccountWithBalance[] = [
  makeAcc({ id: 'bancos', code: '102-01-001', name: 'Bancos', type: 'ACTIVO', nature: 'DEUDORA' }),
  makeAcc({ id: 'v401_p', code: '401-00-000', name: 'Ventas Padre', type: 'INGRESOS', nature: 'ACREEDORA', level: 2, isAffectable: false }),
  makeAcc({ id: 'v401', code: '401-01-001', name: 'Ventas Gravadas 16%', parentCode: '401-00-000', type: 'INGRESOS', nature: 'ACREEDORA' }),
  makeAcc({ id: 'd402', code: '402-01-001', name: 'Devoluciones s/Ventas', type: 'INGRESOS', nature: 'DEUDORA', satGroupCode: '402.01' }),
  makeAcc({ id: 'c501', code: '501-01-001', name: 'Costo de Ventas', type: 'COSTOS', nature: 'DEUDORA' }),
  makeAcc({ id: 'dc502', code: '502-01-001', name: 'Descuentos s/Compras', type: 'COSTOS', nature: 'ACREEDORA', satGroupCode: '502.01' }),
  makeAcc({ id: 'g601', code: '601-01-001', name: 'Gastos Generales', type: 'GASTOS', nature: 'DEUDORA' }),
  makeAcc({ id: 'rp702', code: '702-01-001', name: 'Productos Financieros', type: 'INGRESOS', nature: 'ACREEDORA', satGroupCode: '702.01' }),
  makeAcc({ id: 'rg701', code: '701-01-001', name: 'Gastos Financieros', type: 'GASTOS', nature: 'DEUDORA', satGroupCode: '701.01' }),
  makeAcc({ id: 'isr801', code: '801-01-001', name: 'ISR del Ejercicio', type: 'GASTOS', nature: 'DEUDORA', satGroupCode: '611.01' }),
  makeAcc({ id: 'nd801', code: '801-01-002', name: 'No Deducibles', type: 'GASTOS', nature: 'DEUDORA', satGroupCode: '601.74' })
];

const POLIZAS: Poliza[] = [
  makePoliza('p1', 1, [
    { accountId: 'bancos', cargo: 1000.1, abono: 0, businessSegmentId: 'seg_a' },
    { accountId: 'v401', cargo: 0, abono: 1000.1, businessSegmentId: 'seg_a' }
  ]),
  makePoliza('p2', 1, [
    { accountId: 'd402', cargo: 100.05, abono: 0, businessSegmentId: 'seg_a' },
    { accountId: 'c501', cargo: 400.2, abono: 0, businessSegmentId: 'seg_a' },
    { accountId: 'dc502', cargo: 0, abono: 50.1, businessSegmentId: 'seg_a' },
    { accountId: 'bancos', cargo: 0, abono: 450.15, businessSegmentId: 'seg_a' }
  ]),
  makePoliza('p3', 6, [
    { accountId: 'v401', cargo: 0, abono: 2000, businessSegmentId: 'seg_b' },
    { accountId: 'g601', cargo: 500, abono: 0, businessSegmentId: 'seg_b' },
    { accountId: 'nd801', cargo: 50, abono: 0, businessSegmentId: 'seg_b' },
    { accountId: 'bancos', cargo: 0, abono: 1450, businessSegmentId: 'seg_b' }
  ]),
  makePoliza('p4', 12, [
    { accountId: 'v401', cargo: 0, abono: 3000, businessSegmentId: 'seg_a' },
    { accountId: 'rp702', cargo: 0, abono: 150, businessSegmentId: 'seg_a' },
    { accountId: 'rg701', cargo: 50, abono: 0, businessSegmentId: 'seg_a' },
    { accountId: 'isr801', cargo: 200, abono: 0, businessSegmentId: 'seg_a' },
    { accountId: 'bancos', cargo: 2900, abono: 0, businessSegmentId: 'seg_a' }
  ]),
  // Póliza de cierre en P13 y póliza CIERRE_ANUAL en P12 deben ser ignoradas
  makePoliza('p13', 13, [
    { accountId: 'v401', cargo: 5900.05, abono: 0 },
    { accountId: 'bancos', cargo: 0, abono: 5900.05 }
  ], { origin: 'CIERRE_ANUAL' }),
  makePoliza('p12c', 12, [
    { accountId: 'v401', cargo: 3000, abono: 0 },
    { accountId: 'bancos', cargo: 0, abono: 3000 }
  ], { origin: 'CIERRE_ANUAL' }),
  // Póliza de otro ejercicio debe ser ignorada
  makePoliza('p2025', 12, [
    { accountId: 'v401', cargo: 0, abono: 9999 },
    { accountId: 'bancos', cargo: 9999, abono: 0 }
  ], { ejercicio: 2025 })
];

const cellVal = (c: unknown): string =>
  typeof c === 'object' && c !== null && 'value' in c
    ? String((c as { value?: unknown }).value ?? '')
    : String(c ?? '');

describe('Ronda 26 - Ola 1: Estado de Resultados 12 Columnas (Ene-Dic)', () => {
  test('1. Acumula en centavos por mes (1..12), maneja contranaturaleza 402/502 y excluye cierre/P13', () => {
    const res = computeMonthlyIncomeStatement12Col(COMPANY, ACCOUNTS, POLIZAS, 2026);

    // Enero (idx 0): Ingresos = 1000.10 - 100.05 = 900.05; Costos = 400.20 - 50.10 = 350.10
    expect(res.totals.ingresos.months[0]).toBe(900.05);
    expect(res.totals.costos.months[0]).toBe(350.1);
    expect(res.totals.utilidadBruta.months[0]).toBe(549.95);

    // Junio (idx 5): Ingresos = 2000; Gastos = 500 + 50 (801-01-002 no deducible es gasto operativo) = 550
    expect(res.totals.ingresos.months[5]).toBe(2000);
    expect(res.totals.gastos.months[5]).toBe(550);
    expect(res.totals.utilidadOperativa.months[5]).toBe(1450);

    // Diciembre (idx 11): NO anulado por CIERRE_ANUAL ni P13
    expect(res.totals.ingresos.months[11]).toBe(3000);
    expect(res.totals.rifProductos.months[11]).toBe(150);
    expect(res.totals.rifGastos.months[11]).toBe(50);
    expect(res.totals.rifNeto.months[11]).toBe(100);
    expect(res.totals.utilidadAntesImpuestos.months[11]).toBe(3100);
    expect(res.totals.isr.months[11]).toBe(200);
    expect(res.totals.utilidadNeta.months[11]).toBe(2900);

    // Totales anuales exactos
    expect(res.totals.ingresos.annualTotal).toBe(5900.05);
    expect(res.totals.costos.annualTotal).toBe(350.1);
    expect(res.totals.utilidadBruta.annualTotal).toBe(5549.95);
    expect(res.totals.gastos.annualTotal).toBe(550);
    expect(res.totals.utilidadOperativa.annualTotal).toBe(4999.95);
    expect(res.totals.rifNeto.annualTotal).toBe(100);
    expect(res.totals.utilidadAntesImpuestos.annualTotal).toBe(5099.95);
    expect(res.totals.isr.annualTotal).toBe(200);
    expect(res.totals.utilidadNeta.annualTotal).toBe(4899.95);

    // Contranatureza 402 y 502 tienen montos negativos en sus buckets
    const devRow = res.ingresos.find((r) => r.code === '402-01-001');
    expect(devRow?.months[0]).toBe(-100.05);
    const descRow = res.costos.find((r) => r.code === '502-01-001');
    expect(descRow?.months[0]).toBe(-50.1);
  });

  test('2. Filtra por businessSegmentId y calcula % Ventas 0 cuando ingresos anuales son cero', () => {
    const segB = computeMonthlyIncomeStatement12Col(COMPANY, ACCOUNTS, POLIZAS, 2026, {
      businessSegmentId: 'seg_b'
    });
    expect(segB.businessSegmentId).toBe('seg_b');
    expect(segB.totals.ingresos.annualTotal).toBe(2000);
    expect(segB.totals.gastos.annualTotal).toBe(550);
    expect(segB.totals.utilidadNeta.annualTotal).toBe(1450);
    expect(segB.totals.utilidadNeta.pctOfSales).toBe(72.5);

    const emptySeg = computeMonthlyIncomeStatement12Col(COMPANY, ACCOUNTS, POLIZAS, 2026, {
      businessSegmentId: 'seg_inexistente'
    });
    expect(emptySeg.totals.ingresos.annualTotal).toBe(0);
    expect(emptySeg.totals.utilidadNeta.pctOfSales).toBe(0);
  });

  test('3. Exporta CSV con BOM UTF-8, 15 columnas y sanitización CWE-1236', () => {
    const formulaAccs = ACCOUNTS.map((a) =>
      a.id === 'v401' ? { ...a, code: '=CMD()', name: 'Ventas, Norte' } : a
    );
    const res = computeMonthlyIncomeStatement12Col(COMPANY, formulaAccs, POLIZAS, 2026);
    const csv = buildIncomeStatement12ColCsv(res, COMPANY, 'SEG-A — Norte');

    expect(csv.startsWith('\uFEFF')).toBe(true);
    const lines = csv.slice(1).split('\r\n');
    expect(lines[0]).toBe('Cuenta,Ene,Feb,Mar,Abr,May,Jun,Jul,Ago,Sep,Oct,Nov,Dic,Total Anual,% Ventas');
    expect(lines[0]!.split(',')).toHaveLength(15);
    expect(csv).toContain(`"'=CMD() Ventas, Norte"`);
    expect(csv).toContain('SEG-A — Norte');
    expect(csv).toContain(COMPANY.rfc);
  });

  test('4. Hoja Excel 12 Columnas incluye membrete de despacho (o fallback) y pie de firmas', () => {
    const res = computeMonthlyIncomeStatement12Col(COMPANY, ACCOUNTS, POLIZAS, 2026);

    const branded = buildEr12ColSheetData(res, COMPANY, BRANDING, 'Norte');
    expect(cellVal(branded[0]?.[0])).toContain(BRANDING.firmName);
    expect(cellVal(branded[0]?.[0])).not.toContain('LIBREPAQ PRO ERP');
    expect(branded[4]).toHaveLength(15);
    expect(cellVal(branded[4]?.[0])).toBe('Cuenta');
    expect(cellVal(branded[4]?.[1])).toBe('Ene');
    expect(cellVal(branded[4]?.[12])).toBe('Dic');
    expect(cellVal(branded[4]?.[13])).toBe('Total Anual');
    expect(cellVal(branded[4]?.[14])).toBe('% Ventas');
    const flatBranded = branded.flat().map(cellVal);
    expect(flatBranded.some((v) => v.includes(`Elaboró: ${BRANDING.preparerName}`))).toBe(true);
    expect(flatBranded.some((v) => v.includes(`Revisó / Dictaminó: ${BRANDING.auditorName}`))).toBe(true);

    const fallback = buildEr12ColSheetData(res, COMPANY);
    expect(cellVal(fallback[0]?.[0])).toContain('LIBREPAQ PRO ERP');
  });

  test('5. Helpers puros y vistas React (selector segmentado + tabla 12 col con pérdidas en text-red-700)', () => {
    expect(fmtPct(250, 1000)).toBe('25.0%');
    expect(fmtPct(100, 0)).toBe('0.0%');
    expect(fmtVarPct(120, 100, 5)).toBe('+20.0%');
    expect(fmtVarPct(120, 100, 13)).toBe('—');
    expect(signedYtd(ACCOUNTS[3]!, 'ACREEDORA')).toBe(-ACCOUNTS[3]!.finalBalance);
    expect(signedMes({ ...ACCOUNTS[2]!, periodCredits: 500, periodCharges: 100 }, 'ACREEDORA')).toBe(400);

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } }
    });
    queryClient.setQueryData(['accounts', COMPANY.id, 2026, 12], ACCOUNTS);
    queryClient.setQueryData(['polizas', COMPANY.id, 2026, 'ALL'], POLIZAS);

    const er12Html = renderToStaticMarkup(
      createElement(
        ToastProvider,
        null,
        createElement(
          QueryClientProvider,
          { client: queryClient },
          createElement(EstadoResultados12ColView, {
            company: COMPANY,
            ejercicio: 2026,
            branding: BRANDING,
            onSelectAccount: () => {}
          })
        )
      )
    );
    expect(er12Html).toContain('sticky left-0');
    expect(er12Html).toContain('tabular-nums');
    expect(er12Html).toContain('text-red-700');
    expect(er12Html).toContain('Exportar CSV');
    expect(er12Html).toContain('Exportar Excel (.xlsx)');
    expect(er12Html).toContain('402-01-001');

    const emptyIncome: FinancialStatementsResponse['incomeStatement'] = {
      ingresos: [],
      totalIngresos: 0,
      costos: [],
      totalCostos: 0,
      utilidadBruta: 0,
      gastos: [],
      totalGastos: 0,
      utilidadNeta: 0
    };
    const tabHtml = renderToStaticMarkup(
      createElement(
        ToastProvider,
        null,
        createElement(
          QueryClientProvider,
          { client: queryClient },
          createElement(EstadoResultadosTab, {
            company: COMPANY,
            ejercicio: 2026,
            periodo: 12,
            mesNombre: 'Diciembre',
            incomeStatement: emptyIncome,
            onSelectAccount: () => {},
            branding: BRANDING
          })
        )
      )
    );
    expect(tabHtml).toContain('7 Col (Mes vs Ant.)');
    expect(tabHtml).toContain('12 Col (Ene–Dic)');

    // Verifica límites de líneas asignados
    const lineCount = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8').split('\n').length;
    expect(lineCount('src/shared/engine/income-statement-12m.engine.ts')).toBeLessThanOrEqual(320);
    expect(lineCount('src/lib/excel-er12-sheet.ts')).toBeLessThanOrEqual(180);
    expect(lineCount('src/views/reportes/EstadoResultados12ColView.tsx')).toBeLessThanOrEqual(330);
    expect(lineCount('src/views/reportes/estadoResultadosHelpers.ts')).toBeLessThanOrEqual(150);
    expect(lineCount('src/views/reportes/EstadoResultadosTab.tsx')).toBeLessThanOrEqual(345);
  });
});
