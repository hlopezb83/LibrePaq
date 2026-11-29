import type { SheetData } from 'write-excel-file/browser';
import { formatBalanceCutoffLabel, formatIncomePeriodLabel, sanitizeSpreadsheetText } from '../shared/date-utils';
import { sumGroupBySatPrefix } from '../shared/engine/dashboard.engine';
import { getLeafIds } from '../shared/engine/financial-reports-helpers';
import { fromCents } from '../shared/engine/invariants-and-math';
import type {
  AccountWithBalance,
  Company,
  FinancialStatementsResponse
} from '../shared/types';
import type { DeliverableBrandingConfig } from './supabase/supabase-deliverables-branding';

export { buildDia17SheetData } from './excel-dia17-sheet';

export function sumSatPrefixesFromTrialBalance(
  trialBalance: readonly AccountWithBalance[],
  prefixes: readonly string[],
  expectedNature: 'DEUDORA' | 'ACREEDORA' = 'DEUDORA'
): number {
  const baseLeaves = getLeafIds(trialBalance);
  const leafIds = new Set(
    trialBalance.filter((a) => a.isAffectable && baseLeaves.has(a.id)).map((a) => a.id)
  );
  const totalCents = prefixes.reduce(
    (sum, prefix) => sum + sumGroupBySatPrefix(trialBalance, leafIds, prefix, expectedNature),
    0
  );
  return fromCents(totalCents);
}

export const sumCashAndBanks101To103 = (trialBalance: readonly AccountWithBalance[]): number =>
  sumSatPrefixesFromTrialBalance(trialBalance, ['101', '102', '103'], 'DEUDORA');

export const xStr = (val: string | null | undefined, bold = false) => ({
  type: String,
  value: sanitizeSpreadsheetText(val ?? ''),
  fontWeight: bold ? ('bold' as const) : undefined
});

export const xNum = (value: number, bold = false, format = '$#,##0.00') => ({
  type: Number,
  value,
  format,
  fontWeight: bold ? ('bold' as const) : undefined
});

export function buildSignatureFooterRows(
  branding?: Partial<DeliverableBrandingConfig> | null
): SheetData {
  if (!branding) return [];
  const preparer = branding.preparerName?.trim() || 'Auxiliar Contable';
  const auditor = branding.auditorName?.trim() || '';
  const cedula = branding.auditorCedula?.trim() || '';
  const legalRep = branding.legalRepName?.trim() || '';
  const legalTitle = branding.legalRepTitle?.trim() || 'Representante Legal';
  const city = branding.issuanceCity?.trim() || '';
  const rows: SheetData = [[]];
  if (city) {
    rows.push([xStr(`Lugar de emisión: ${city}`)]);
  }
  rows.push([
    xStr(`Elaboró: ${preparer}`),
    xStr(auditor ? `Revisó / Dictaminó: ${auditor}${cedula ? ` (${cedula})` : ''}` : ''),
    xStr(legalRep ? `Autorizó: ${legalRep} (${legalTitle})` : '')
  ]);
  return rows;
}

const signedBal = (a: AccountWithBalance, expected: 'DEUDORA' | 'ACREEDORA') =>
  a.nature === expected ? a.finalBalance : -a.finalBalance;

const signedMes = (a: AccountWithBalance, expected: 'DEUDORA' | 'ACREEDORA') =>
  expected === 'ACREEDORA' ? a.periodCredits - a.periodCharges : a.periodCharges - a.periodCredits;

const isNonZeroRow = (a: AccountWithBalance) =>
  Math.abs(a.initialBalanceComputed) >= 0.01 ||
  Math.abs(a.periodCharges) >= 0.01 ||
  Math.abs(a.periodCredits) >= 0.01 ||
  Math.abs(a.finalBalance) >= 0.01;

export function buildBalanzaSheetData(
  reportsData: FinancialStatementsResponse,
  company: Company,
  year: number,
  period: number,
  mesLabel: string,
  hideZeroAccounts: boolean,
  branding?: Partial<DeliverableBrandingConfig> | null
): SheetData {
  const rowsSource = hideZeroAccounts
    ? reportsData.trialBalance.filter(isNonZeroRow)
    : reportsData.trialBalance;
  const t = reportsData.totals;
  const cutoff = formatBalanceCutoffLabel(year, period, mesLabel);
  const firmHeader = branding?.firmName?.trim() || 'LIBREPAQ PRO ERP';

  return [
    [xStr(`${firmHeader} — BALANZA DE COMPROBACIÓN (ANEXO 24 SAT / NIF B-1)`, true)],
    [xStr(`${company.name} | RFC: ${company.rfc} | ${cutoff}`, true)],
    [xStr(`Régimen: ${company.regimenFiscal} | Cifras en MXN`)],
    [],
    [
      { value: 'Código Cuenta', fontWeight: 'bold' },
      { value: 'Nombre de la Cuenta', fontWeight: 'bold' },
      { value: 'Agrupador SAT', fontWeight: 'bold' },
      { value: 'Naturaleza', fontWeight: 'bold' },
      { value: 'Nivel', fontWeight: 'bold', align: 'center' },
      { value: 'Saldo Inicial', fontWeight: 'bold', align: 'right' },
      { value: 'Cargos (Debe)', fontWeight: 'bold', align: 'right' },
      { value: 'Abonos (Haber)', fontWeight: 'bold', align: 'right' },
      { value: 'Saldo Final', fontWeight: 'bold', align: 'right' }
    ],
    ...rowsSource.map((r): SheetData[number] => [
      xStr(r.code),
      xStr(r.name),
      xStr(r.satGroupCode),
      xStr(r.nature),
      { type: Number, value: r.level },
      xNum(r.initialBalanceComputed),
      xNum(r.periodCharges),
      xNum(r.periodCredits),
      xNum(r.finalBalance, r.level === 1)
    ]),
    [
      xStr('SUMAS IGUALES (DEUDOR / CARGOS)', true),
      xStr('Validación 3/3 Saldo Inicial, Movimientos y Saldo Final', true),
      xStr(''),
      xStr('DEUDORA', true),
      xStr(''),
      xNum(t.initialDeudor, true),
      xNum(t.totalCargos, true),
      xStr(''),
      xNum(t.finalDeudor, true)
    ],
    [
      xStr('SUMAS IGUALES (ACREEDOR / ABONOS)', true),
      xStr('Contrapartida Acreedora', true),
      xStr(''),
      xStr('ACREEDORA', true),
      xStr(''),
      xNum(t.initialAcreedor, true),
      xStr(''),
      xNum(t.totalAbonos, true),
      xNum(t.finalAcreedor, true)
    ],
    ...buildSignatureFooterRows(branding)
  ];
}

export function buildEstadoResultadosSheetData(
  reportsData: FinancialStatementsResponse,
  company: Company,
  year: number,
  period: number,
  mesLabel: string,
  formatVerticalPct: (amount: number, base: number) => string,
  hideZeroAccounts: boolean,
  prevMonthIncomeStatement?: FinancialStatementsResponse['incomeStatement'] | null,
  branding?: Partial<DeliverableBrandingConfig> | null
): SheetData {
  const er = reportsData.incomeStatement;
  const p = er.periodTotals;
  const pm = prevMonthIncomeStatement?.periodTotals;
  const utilOp = er.utilidadOperativa ?? er.utilidadBruta - er.totalGastos;
  const rifNeto = er.rifNeto ?? 0;
  const uai = er.utilidadAntesImpuestos ?? utilOp + rifNeto;
  const totalIsr = er.totalIsr ?? 0;
  const cutoff = formatIncomePeriodLabel(year, period, mesLabel);
  const safePct = (val: number) =>
    !er.totalIngresos || Math.abs(er.totalIngresos) < 0.01 ? '0.0%' : formatVerticalPct(val, er.totalIngresos);
  const safeMesPct = (val: number) =>
    !(p?.totalIngresos) || Math.abs(p.totalIngresos) < 0.01 ? '0.0%' : formatVerticalPct(val, p.totalIngresos);
  const momPct = (cur: number, prev: number) =>
    period === 13
      ? 'N/A — Cierre'
      : Math.abs(prev) < 0.01
        ? 'N/A'
        : `${(((cur - prev) / Math.abs(prev)) * 100).toFixed(1)}%`;

  const prevAccMap = new Map<string, AccountWithBalance>();
  if (prevMonthIncomeStatement) {
    for (const grp of [
      prevMonthIncomeStatement.ingresos,
      prevMonthIncomeStatement.costos,
      prevMonthIncomeStatement.gastos,
      prevMonthIncomeStatement.rifProductos ?? [],
      prevMonthIncomeStatement.rifGastos ?? [],
      prevMonthIncomeStatement.isrEjercicio ?? []
    ]) {
      for (const a of grp) prevAccMap.set(a.code, a);
    }
  }

  const filterList = (list: AccountWithBalance[], expected: 'DEUDORA' | 'ACREEDORA') =>
    hideZeroAccounts
      ? list.filter((a) => {
          const prevAcc = prevAccMap.get(a.code);
          const prevMes = prevAcc ? signedMes(prevAcc, expected) : 0;
          return (
            Math.abs(a.finalBalance) >= 0.01 ||
            Math.abs(signedMes(a, expected)) >= 0.01 ||
            Math.abs(prevMes) >= 0.01
          );
        })
      : list;

  const mapRow = (label: string, a: AccountWithBalance, expected: 'DEUDORA' | 'ACREEDORA'): SheetData[number] => {
    const mes = signedMes(a, expected);
    const prevAcc = prevAccMap.get(a.code);
    const prevMes = prevAcc ? signedMes(prevAcc, expected) : 0;
    const ytd = signedBal(a, expected);
    return [
      xStr(label),
      xStr(a.code),
      xStr(a.name),
      xNum(mes),
      xStr(safeMesPct(mes)),
      xNum(prevMes),
      xStr(momPct(mes, prevMes)),
      xNum(ytd),
      xStr(safePct(ytd))
    ];
  };

  const subtotal = (rubro: string, desc: string, mesVal: number, prevMesVal: number, ytdVal: number): SheetData[number] => [
    xStr(rubro, true),
    xStr(''),
    xStr(desc, true),
    xNum(mesVal, true),
    xStr(safeMesPct(mesVal), true),
    xNum(prevMesVal, true),
    xStr(momPct(mesVal, prevMesVal), true),
    xNum(ytdVal, true),
    xStr(safePct(ytdVal), true)
  ];

  const firmHeader = branding?.firmName?.trim() || 'LIBREPAQ PRO ERP';

  return [
    [xStr(`${firmHeader} — ESTADO DE RESULTADOS INTEGRAL (NIF B-3)`, true)],
    [xStr(`${company.name} | RFC: ${company.rfc} | ${cutoff}`, true)],
    [xStr('Comparativo Del Mes, Mes Anterior (MoM) y Acumulado YTD • Cifras en MXN')],
    [],
    [
      { value: 'Rubro Contable', fontWeight: 'bold' },
      { value: 'Código', fontWeight: 'bold' },
      { value: 'Nombre Cuenta', fontWeight: 'bold' },
      { value: 'Del Mes MXN', fontWeight: 'bold', align: 'right' },
      { value: '% Vert. Mes', fontWeight: 'bold', align: 'right' },
      { value: 'Mes Ant. MXN', fontWeight: 'bold', align: 'right' },
      { value: 'Var. MoM %', fontWeight: 'bold', align: 'right' },
      { value: 'Acumulado YTD MXN', fontWeight: 'bold', align: 'right' },
      { value: '% s/Ventas YTD', fontWeight: 'bold', align: 'right' }
    ],
    ...filterList(er.ingresos, 'ACREEDORA').map((a) => mapRow('INGRESOS', a, 'ACREEDORA')),
    subtotal('TOTAL INGRESOS', 'Ventas Netas del Periodo', p?.totalIngresos ?? 0, pm?.totalIngresos ?? 0, er.totalIngresos),
    ...filterList(er.costos, 'DEUDORA').map((a) => mapRow('COSTOS', a, 'DEUDORA')),
    subtotal('TOTAL COSTOS', 'Costo de Ventas NIF B-3', p?.totalCostos ?? 0, pm?.totalCostos ?? 0, er.totalCostos),
    subtotal('UTILIDAD BRUTA', 'Utilidad Bruta Operativa', p?.utilidadBruta ?? 0, pm?.utilidadBruta ?? 0, er.utilidadBruta),
    ...filterList(er.gastos, 'DEUDORA').map((a) => mapRow('GASTOS', a, 'DEUDORA')),
    subtotal('TOTAL GASTOS', 'Gastos Generales de Operación', p?.totalGastos ?? 0, pm?.totalGastos ?? 0, er.totalGastos),
    subtotal('UTILIDAD DE OPERACIÓN', 'Resultado de Operación (NIF B-3)', p?.utilidadOperativa ?? 0, pm?.utilidadOperativa ?? 0, utilOp),
    ...filterList(er.rifProductos ?? [], 'ACREEDORA').map((a) => mapRow('RIF PRODUCTOS', a, 'ACREEDORA')),
    ...filterList(er.rifGastos ?? [], 'DEUDORA').map((a) => mapRow('RIF GASTOS', a, 'DEUDORA')),
    subtotal('RIF NETO', 'Resultado Integral de Financiamiento (702 - 701)', p?.rifNeto ?? 0, pm?.rifNeto ?? 0, rifNeto),
    subtotal('UTILIDAD ANTES DE IMPUESTOS', 'Utilidad antes de Impuestos (UAI)', p?.utilidadAntesImpuestos ?? 0, pm?.utilidadAntesImpuestos ?? 0, uai),
    ...filterList(er.isrEjercicio ?? [], 'DEUDORA').map((a) => mapRow('ISR EJERCICIO', a, 'DEUDORA')),
    ...(totalIsr !== 0 || (er.isrEjercicio && er.isrEjercicio.length > 0)
      ? [subtotal('PROVISIÓN ISR', 'Provisión ISR del Ejercicio (NIF D-4)', p?.totalIsr ?? 0, pm?.totalIsr ?? 0, totalIsr)]
      : []),
    subtotal(
      er.utilidadNeta < 0 ? 'PÉRDIDA NETA DEL EJERCICIO' : 'UTILIDAD NETA DEL EJERCICIO',
      'Resultado Neto Contable del Periodo (NIF B-3)',
      p?.utilidadNeta ?? 0,
      pm?.utilidadNeta ?? 0,
      er.utilidadNeta
    ),
    ...buildSignatureFooterRows(branding)
  ];
}

export function buildBalanceGeneralSheetData(
  reportsData: FinancialStatementsResponse,
  company: Company,
  year: number,
  period: number,
  mesLabel: string,
  hideZeroAccounts: boolean,
  branding?: Partial<DeliverableBrandingConfig> | null
): SheetData {
  const bg = reportsData.balanceSheet;
  const nif = bg.nifB6;
  const cutoff = formatBalanceCutoffLabel(year, period, mesLabel);
  const totalCapital = bg.totalPasivoMasCapital - bg.totalPasivo;

  const filterZero = (list: AccountWithBalance[]) =>
    hideZeroAccounts ? list.filter((a) => Math.abs(a.finalBalance) >= 0.01) : list;

  const mapBgRow = (section: string, a: AccountWithBalance, expected: 'DEUDORA' | 'ACREEDORA', markPending305 = false): SheetData[number] => {
    const val = signedBal(a, expected);
    const labelName = markPending305 && a.code.startsWith('305-') ? `${a.name} (Pendiente traspaso de Asamblea — ejercicio anterior)` : a.name;
    return [
      xStr(section),
      xStr(a.code),
      xStr(labelName),
      a.isAffectable ? xNum(val) : xStr(''),
      !a.isAffectable ? xNum(val, true) : xStr('')
    ];
  };
  const capGanadoRows = filterZero(nif?.capitalGanado ?? []);
  const hasPrior305InCapGanado = capGanadoRows.some((a) => a.code.startsWith('305-'));

  const firmHeader = branding?.firmName?.trim() || 'LIBREPAQ PRO ERP';

  return [
    [xStr(`${firmHeader} — BALANCE GENERAL / SITUACIÓN FINANCIERA (NIF B-6)`, true)],
    [xStr(`${company.name} | RFC: ${company.rfc} | ${cutoff}`, true)],
    [xStr(`Ecuación Contable: ${bg.isBalanced ? 'CUADRADA (A = P + C)' : 'CON DIFERENCIA'} • Cifras en MXN`)],
    [],
    [
      { value: 'Clasificación NIF B-6', fontWeight: 'bold' },
      { value: 'Código', fontWeight: 'bold' },
      { value: 'Nombre de la Cuenta', fontWeight: 'bold' },
      { value: 'Saldo Cuenta MXN', fontWeight: 'bold', align: 'right' },
      { value: 'Subtotal Rubro MXN', fontWeight: 'bold', align: 'right' }
    ],
    ...filterZero(nif?.activoCirculante ?? bg.activos).map((a) => mapBgRow('ACTIVO CIRCULANTE', a, 'DEUDORA')),
    ...(nif ? [[xStr('SUBTOTAL ACTIVO CIRCULANTE', true), xStr(''), xStr('Total Activo Circulante', true), xStr(''), xNum(nif.totalActivoCirculante, true)]] : []),
    ...filterZero(nif?.activoNoCirculante ?? []).map((a) => mapBgRow('ACTIVO NO CIRCULANTE', a, 'DEUDORA')),
    ...(nif ? [[xStr('SUBTOTAL ACTIVO NO CIRCULANTE', true), xStr(''), xStr('Total Activo No Circulante', true), xStr(''), xNum(nif.totalActivoNoCirculante, true)]] : []),
    [xStr('TOTAL ACTIVO', true), xStr('100'), xStr('Total Activo Neto (NIF B-6)', true), xStr(''), xNum(bg.totalActivo, true)],
    ...filterZero(nif?.pasivoCortoPlazo ?? bg.pasivos).map((a) => mapBgRow('PASIVO CORTO PLAZO', a, 'ACREEDORA')),
    ...(nif ? [[xStr('SUBTOTAL PASIVO CORTO PLAZO', true), xStr(''), xStr('Total Pasivo a Corto Plazo', true), xStr(''), xNum(nif.totalPasivoCortoPlazo, true)]] : []),
    ...filterZero(nif?.pasivoLargoPlazo ?? []).map((a) => mapBgRow('PASIVO LARGO PLAZO', a, 'ACREEDORA')),
    ...(nif && (nif.pasivoLargoPlazo.length > 0 || Math.abs(nif.totalPasivoLargoPlazo) >= 0.01)
      ? [[xStr('SUBTOTAL PASIVO LARGO PLAZO', true), xStr(''), xStr('Total Pasivo a Largo Plazo', true), xStr(''), xNum(nif.totalPasivoLargoPlazo, true)]]
      : []),
    [xStr('TOTAL PASIVO', true), xStr('200'), xStr('Total Pasivo', true), xStr(''), xNum(bg.totalPasivo, true)],
    ...filterZero(nif?.capitalContribuido ?? bg.capital).map((a) => mapBgRow('CAPITAL CONTRIBUIDO', a, 'ACREEDORA')),
    ...(nif ? [[xStr('SUBTOTAL CAPITAL CONTRIBUIDO', true), xStr(''), xStr('Total Capital Contribuido', true), xStr(''), xNum(nif.totalCapitalContribuido, true)]] : []),
    ...capGanadoRows.map((a) => mapBgRow('CAPITAL GANADO', a, 'ACREEDORA', true)),
    [xStr('CAPITAL GANADO'), xStr(hasPrior305InCapGanado ? 'NIF B-3' : '305-01-001'), xStr(hasPrior305InCapGanado ? 'Resultado (Utilidad / Pérdida) del Ejercicio en Curso' : 'Resultado (Utilidad / Pérdida) del Ejercicio Actual'), xNum(bg.utilidadEjercicio), xStr('')],
    ...(nif ? [[xStr('SUBTOTAL CAPITAL GANADO', true), xStr(''), xStr('Total Capital Ganado', true), xStr(''), xNum(nif.totalCapitalGanado, true)]] : []),
    [xStr('TOTAL CAPITAL CONTABLE', true), xStr('300'), xStr('Total Capital Contable', true), xStr(''), xNum(totalCapital, true)],
    [xStr('TOTAL PASIVO Y CAPITAL', true), xStr(''), xStr('Suma de Pasivo y Capital Contable', true), xStr(''), xNum(bg.totalPasivoMasCapital, true)],
    ...buildSignatureFooterRows(branding)
  ];
}
