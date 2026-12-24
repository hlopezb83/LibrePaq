import { downloadBlobFile, downloadCsvFile } from '../../lib/formatters';
import { buildIncomeStatement12ColCsv, type IncomeStatement12ColData } from '../../shared/engine/income-statement-12m.engine';
import type { AccountWithBalance, FinancialStatementsResponse } from '../../shared/types';
import type { AnnualTaxSummaryResponse } from '../../shared/types/annual-tax.types';
import type { ReportTabId } from './ReportesHeaderBar';
import { exportarResultadosCsv, signedYtd } from './exportarResultadosCsv';
import { exportarDeclaracionCsv } from './exportarDeclaracionCsv';

export interface BalanzaExportFilterOptions {
  levelScope?: 'ALL' | 'MAYOR' | 'SUBCUENTAS' | 'AFECTABLES' | 'N2';
  omitZeroAccounts?: boolean;
}

export function filterBalanzaAccounts(
  accounts: readonly AccountWithBalance[],
  options?: BalanzaExportFilterOptions
): AccountWithBalance[] {
  const scope = options?.levelScope ?? 'ALL';
  const omitZero = Boolean(options?.omitZeroAccounts);
  return accounts.filter((r) => {
    if (scope === 'MAYOR' && r.level !== 1) return false;
    if ((scope === 'SUBCUENTAS' || scope === 'N2') && r.level > 2) return false;
    if (scope === 'AFECTABLES' && !r.isAffectable) return false;
    if (
      omitZero &&
      Math.abs(r.initialBalanceComputed) < 0.01 &&
      Math.abs(r.periodCharges) < 0.01 &&
      Math.abs(r.periodCredits) < 0.01 &&
      Math.abs(r.finalBalance) < 0.01
    ) {
      return false;
    }
    return true;
  });
}

export function exportBalanzaCsvOnly(params: {
  simulation?: FinancialStatementsResponse['simulation'];
  company: FinancialStatementsResponse['company'];
  ejercicio: number;
  periodo: number;
  trialBalance: readonly AccountWithBalance[];
  balanzaOptions?: BalanzaExportFilterOptions;
}): string {
  if (params.simulation) throw Error('Usa el CSV del laboratorio para una simulación.');
  const { company, ejercicio, periodo, trialBalance, balanzaOptions } = params;
  const periodCode = `P${String(periodo).padStart(2, '0')}`;
  const headers = [
    'Código Cuenta', 'Nombre de la Cuenta', 'Agrupador SAT', 'Naturaleza',
    'Nivel', 'Saldo Inicial', 'Cargos (Debe)', 'Abonos (Haber)', 'Saldo Final'
  ];
  const filtered = filterBalanzaAccounts(trialBalance, balanzaOptions);
  const rows = filtered.map((r) => [
    r.code, r.name, r.satGroupCode, r.nature, r.level,
    r.initialBalanceComputed, r.periodCharges, r.periodCredits, r.finalBalance
  ]);
  downloadCsvFile(`Balanza_${company.rfc}_${ejercicio}_${periodCode}.csv`, headers, rows);
  return 'Balanza de Comprobación exportada en CSV';
}

export function exportActiveReportCsv(params: {
  activeTab: ReportTabId;
  data: FinancialStatementsResponse;
  annualTaxData?: AnnualTaxSummaryResponse | null;
  balanzaOptions?: BalanzaExportFilterOptions;
  prevMonthIncomeStatement?: FinancialStatementsResponse['incomeStatement'] | null;
  segmentLabel?: string | null;
  incomeStatement12Col?: IncomeStatement12ColData | null;
}): string {
  if (params.data.simulation) throw Error('Usa el CSV del laboratorio para una simulación.');
  const { activeTab, data, annualTaxData, balanzaOptions, prevMonthIncomeStatement, segmentLabel, incomeStatement12Col } = params;
  const periodCode = `P${String(data.periodo).padStart(2, '0')}`;

  if (activeTab === 'RESULTADOS' && incomeStatement12Col) {
    const csv = buildIncomeStatement12ColCsv(incomeStatement12Col, data.company, segmentLabel);
    const safeRfc = data.company.rfc.replace(/[^a-zA-Z0-9]/g, '');
    const segSlug = segmentLabel?.trim()
      ? `_${segmentLabel.trim().replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 24)}`
      : '';
    downloadBlobFile(
      `Estado_Resultados_12M_${safeRfc}_${data.ejercicio}${segSlug}.csv`,
      csv,
      'text/csv;charset=utf-8;'
    );
    return 'Estado de Resultados 12 Columnas exportado en CSV';
  }

  if (activeTab === 'RESULTADOS') {
    return exportarResultadosCsv(data, periodCode, prevMonthIncomeStatement, segmentLabel);
  }

  if (activeTab === 'BALANCE') {
    const bs = data.balanceSheet;
    const nif = bs.nifB6;
    const capGanado = nif?.capitalGanado ?? [];
    const hasPrior305InCapGanado = capGanado.some((a) => a.code.startsWith('305-'));
    const rows: Array<Array<string | number>> = [
      ...(nif?.activoCirculante ?? bs.activos).map((a) => ['ACTIVO CIRCULANTE', a.code, a.name, signedYtd(a, 'DEUDORA')]),
      ...(nif ? [['SUBTOTAL ACTIVO CIRCULANTE', '', 'Total Activo Circulante', nif.totalActivoCirculante]] : []),
      ...(nif?.activoNoCirculante ?? []).map((a) => ['ACTIVO NO CIRCULANTE', a.code, a.name, signedYtd(a, 'DEUDORA')]),
      ...(nif ? [['SUBTOTAL ACTIVO NO CIRCULANTE', '', 'Total Activo No Circulante', nif.totalActivoNoCirculante]] : []),
      ['TOTAL ACTIVO', '100', 'Total Activo', bs.totalActivo],
      ...(nif?.pasivoCortoPlazo ?? bs.pasivos).map((a) => ['PASIVO CORTO PLAZO', a.code, a.name, signedYtd(a, 'ACREEDORA')]),
      ...(nif ? [['SUBTOTAL PASIVO CORTO PLAZO', '', 'Total Pasivo a Corto Plazo', nif.totalPasivoCortoPlazo]] : []),
      ...(nif?.pasivoLargoPlazo ?? []).map((a) => ['PASIVO LARGO PLAZO', a.code, a.name, signedYtd(a, 'ACREEDORA')]),
      ...(nif ? [['SUBTOTAL PASIVO LARGO PLAZO', '', 'Total Pasivo a Largo Plazo', nif.totalPasivoLargoPlazo]] : []),
      ['TOTAL PASIVO', '200', 'Total Pasivo', bs.totalPasivo],
      ...(nif?.capitalContribuido ?? bs.capital).map((a) => ['CAPITAL CONTRIBUIDO', a.code, a.name, signedYtd(a, 'ACREEDORA')]),
      ...(nif ? [['SUBTOTAL CAPITAL CONTRIBUIDO', '', 'Total Capital Contribuido', nif.totalCapitalContribuido]] : []),
      ...capGanado.map((a) => [
        'CAPITAL GANADO',
        a.code,
        a.code.startsWith('305-') ? `${a.name} (Pendiente traspaso de Asamblea — ejercicio anterior)` : a.name,
        signedYtd(a, 'ACREEDORA')
      ]),
      [
        'UTILIDAD EJERCICIO',
        hasPrior305InCapGanado ? 'NIF B-3' : '305-01-001',
        hasPrior305InCapGanado ? 'Resultado del Ejercicio en Curso' : 'Resultado del Ejercicio Actual',
        bs.utilidadEjercicio
      ],
      ...(nif ? [['SUBTOTAL CAPITAL GANADO', '', 'Total Capital Ganado', nif.totalCapitalGanado]] : []),
      ['TOTAL CAPITAL', '300', 'Total Capital Contable', bs.totalPasivoMasCapital - bs.totalPasivo],
      ['PASIVO + CAPITAL', '', 'Suma Pasivo y Capital Contable', bs.totalPasivoMasCapital]
    ];
    downloadCsvFile(
      `Balance_General_${data.company.rfc}_${data.ejercicio}_${periodCode}.csv`,
      ['Clasificación', 'Código', 'Nombre Cuenta', 'Saldo Final MXN'],
      rows
    );
    return 'Balance General exportado en CSV';
  }

  if (activeTab === 'ANUAL' && annualTaxData) {
    return exportarDeclaracionCsv(data, annualTaxData);
  }

  return exportBalanzaCsvOnly({
    company: data.company,
    ejercicio: data.ejercicio,
    periodo: data.periodo,
    trialBalance: data.trialBalance,
    balanzaOptions
  });
}
