import type { SheetData } from 'write-excel-file/browser';
import { formatBalanceCutoffLabel } from '../shared/date-utils';
import { sumGroupBySatPrefix } from '../shared/engine/dashboard.engine';
import { getLeafIds } from '../shared/engine/financial-reports-helpers';
import { fromCents } from '../shared/engine/invariants-and-math';
import type { AccountWithBalance, Company, FinancialStatementsResponse } from '../shared/types';
import type { DeliverableBrandingConfig } from './supabase/supabase-deliverables-branding';
import { xStr, xNum, buildSignatureFooterRows, signedBal } from './excel-celdas';
export { xStr, xNum, buildSignatureFooterRows } from './excel-celdas';
export { buildEstadoResultadosSheetData } from './excel-resultados';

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
