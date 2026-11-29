import { downloadBlobFile, downloadCsvFile } from '../../lib/formatters';
import {
  buildIncomeStatement12ColCsv,
  type IncomeStatement12ColData
} from '../../shared/engine/income-statement-12m.engine';
import type {
  AccountWithBalance,
  FinancialStatementsResponse
} from '../../shared/types';
import type { AnnualTaxSummaryResponse } from '../../shared/types/annual-tax.types';
import type { ReportTabId } from './ReportesHeaderBar';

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

const signedYtd = (a: AccountWithBalance, expected: 'ACREEDORA' | 'DEUDORA') =>
  a.nature === expected ? a.finalBalance : -a.finalBalance;

const signedMes = (a: AccountWithBalance, expected: 'ACREEDORA' | 'DEUDORA') =>
  expected === 'ACREEDORA' ? a.periodCredits - a.periodCharges : a.periodCharges - a.periodCredits;

export function exportBalanzaCsvOnly(params: {
  company: FinancialStatementsResponse['company'];
  ejercicio: number;
  periodo: number;
  trialBalance: readonly AccountWithBalance[];
  balanzaOptions?: BalanzaExportFilterOptions;
}): string {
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
    const er = data.incomeStatement;
    const p = er.periodTotals;
    const pm = prevMonthIncomeStatement?.periodTotals;
    const activeSegment = segmentLabel?.trim() || 'Consolidado';
    const base = er.totalIngresos || 0;
    const baseMes = p?.totalIngresos || 0;
    const pct = (val: number) => (Math.abs(base) >= 0.01 ? `${((val / base) * 100).toFixed(1)}%` : '0.0%');
    const pctMes = (val: number) => (Math.abs(baseMes) >= 0.01 ? `${((val / baseMes) * 100).toFixed(1)}%` : '0.0%');
    const momPct = (cur: number, prev: number) =>
      data.periodo === 13
        ? 'N/A — Cierre'
        : Math.abs(prev) < 0.01
          ? 'N/A'
          : `${(((cur - prev) / Math.abs(prev)) * 100).toFixed(1)}%`;
    const totalIsr = er.totalIsr ?? 0;
    const utilOp = er.utilidadOperativa ?? er.utilidadBruta - er.totalGastos;
    const rifNeto = er.rifNeto ?? 0;
    const uai = er.utilidadAntesImpuestos ?? utilOp + rifNeto;

    const prevMap = new Map<string, AccountWithBalance>();
    if (prevMonthIncomeStatement) {
      for (const grp of [
        prevMonthIncomeStatement.ingresos,
        prevMonthIncomeStatement.costos,
        prevMonthIncomeStatement.gastos,
        prevMonthIncomeStatement.rifProductos ?? [],
        prevMonthIncomeStatement.rifGastos ?? [],
        prevMonthIncomeStatement.isrEjercicio ?? []
      ]) {
        for (const a of grp) prevMap.set(a.code, a);
      }
    }

    const mapRow = (rubro: string, a: AccountWithBalance, expected: 'ACREEDORA' | 'DEUDORA') => {
      const mes = signedMes(a, expected);
      const prevAcc = prevMap.get(a.code);
      const prevMes = prevAcc ? signedMes(prevAcc, expected) : 0;
      const ytd = signedYtd(a, expected);
      return [rubro, activeSegment, a.code, a.name, mes, pctMes(mes), prevMes, momPct(mes, prevMes), ytd, pct(ytd)];
    };

    const subRow = (rubro: string, desc: string, mesVal: number, prevMesVal: number, ytdVal: number): Array<string | number> => [
      rubro, activeSegment, '', desc, mesVal, pctMes(mesVal), prevMesVal, momPct(mesVal, prevMesVal), ytdVal, pct(ytdVal)
    ];

    const rows: Array<Array<string | number>> = [
      ...er.ingresos.map((a) => mapRow('INGRESOS', a, 'ACREEDORA')),
      subRow('TOTAL INGRESOS', 'Ventas Netas del Periodo', p?.totalIngresos ?? 0, pm?.totalIngresos ?? 0, er.totalIngresos),
      ...er.costos.map((a) => mapRow('COSTOS', a, 'DEUDORA')),
      subRow('TOTAL COSTOS', 'Costo de Ventas', p?.totalCostos ?? 0, pm?.totalCostos ?? 0, er.totalCostos),
      subRow('UTILIDAD BRUTA', 'Utilidad Bruta Operativa', p?.utilidadBruta ?? 0, pm?.utilidadBruta ?? 0, er.utilidadBruta),
      ...er.gastos.map((a) => mapRow('GASTOS', a, 'DEUDORA')),
      subRow('TOTAL GASTOS', 'Gastos Generales de Operación', p?.totalGastos ?? 0, pm?.totalGastos ?? 0, er.totalGastos),
      subRow('UTILIDAD DE OPERACION', 'Utilidad de Operación (NIF B-3)', p?.utilidadOperativa ?? 0, pm?.utilidadOperativa ?? 0, utilOp),
      ...(er.rifProductos ?? []).map((a) => mapRow('RIF PRODUCTOS', a, 'ACREEDORA')),
      ...(er.rifGastos ?? []).map((a) => mapRow('RIF GASTOS', a, 'DEUDORA')),
      subRow('RIF NETO', 'Resultado Integral de Financiamiento (702 - 701)', p?.rifNeto ?? 0, pm?.rifNeto ?? 0, rifNeto),
      subRow('UAI', 'Utilidad antes de Impuestos', p?.utilidadAntesImpuestos ?? 0, pm?.utilidadAntesImpuestos ?? 0, uai),
      ...(er.isrEjercicio ?? []).map((a) => mapRow('ISR EJERCICIO', a, 'DEUDORA')),
      ...(totalIsr !== 0 || (er.isrEjercicio && er.isrEjercicio.length > 0)
        ? [subRow('PROVISION ISR', 'Provisión ISR del Ejercicio (NIF D-4)', p?.totalIsr ?? 0, pm?.totalIsr ?? 0, totalIsr)]
        : []),
      subRow('UTILIDAD NETA', 'Utilidad Neta del Periodo (NIF B-3)', p?.utilidadNeta ?? 0, pm?.utilidadNeta ?? 0, er.utilidadNeta)
    ];

    const segSlug = segmentLabel?.trim()
      ? `_${segmentLabel.trim().replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 24)}`
      : '';
    downloadCsvFile(
      `Estado_Resultados_${data.company.rfc}_${data.ejercicio}_${periodCode}${segSlug}.csv`,
      ['Rubro Contable', 'Segmento', 'Código', 'Nombre Cuenta', 'Del Mes MXN', '% Mes', 'Mes Ant. MXN', 'Var. MoM %', 'Acumulado YTD MXN', '% s/Ventas'],
      rows
    );
    return 'Estado de Resultados exportado en CSV';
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
    const { reconciliation: rec, determination: det, inflation: inf } = annualTaxData;
    const isPersonaFisica =
      det.tipoRegimenAnual === 'PF_RESICO' || det.tipoRegimenAnual === 'PF_ART152';
    const isPfResico = det.tipoRegimenAnual === 'PF_RESICO';
    const isPmResico = det.tipoRegimenAnual === 'PM_RESICO';
    const pmResicoDedFlujo = det.ingresosNominales - rec.utilidadFiscalAntesPtu;
    const anualRows: Array<Array<string | number>> = isPersonaFisica
      ? [
          ['Base Gravable Persona Física', 'Ingresos Cobrados / Acumulables del Ejercicio', det.ingresosNominales],
          ...(isPfResico
            ? []
            : [
                ['Base Gravable Persona Física', '(-) Deducciones Autorizadas y PTU Pagada', -(det.ingresosNominales - rec.utilidadFiscal)],
                ['Base Gravable Persona Física', '(-) Pérdidas Fiscales Aplicadas', -rec.perdidasFiscalesAplicadas],
                ['Base Gravable Persona Física', '(-) Deducciones Personales Aplicadas (Art. 151 LISR)', -(rec.deduccionesPersonalesAplicadas ?? 0)]
              ]),
          ['Base Gravable Persona Física', '(=) Base / Resultado Fiscal Anual', isPfResico ? det.ingresosNominales : rec.resultadoFiscal],
          ['Determinación ISR Anual', 'Tasa / Tarifa Aplicable (%)', `${det.tasaAplicablePct.toFixed(2)}%`],
          ['Determinación ISR Anual', 'ISR Anual Causado', det.isrAnualCausado],
          ['Determinación ISR Anual', '(-) Pagos Provisionales Efectuados', -det.pagosProvisionalesEfectuados],
          ['Determinación ISR Anual', '(-) ISR Retenido Acreditable', -det.isrRetenidoAcreditable],
          ['Determinación ISR Anual', det.isrAnualCargoFavor >= 0 ? '(=) ISR Anual a Cargo' : '(=) Saldo a Favor de ISR', det.isrAnualCargoFavor >= 0 ? det.isrACargo : det.isrAFavor],
          ...(det.ptuPorPagar10Pct > 0 ? [['Determinación ISR Anual', 'PTU por Pagar (10%)', det.ptuPorPagar10Pct]] : [])
        ]
      : [
          ...(isPmResico
            ? [
                ['Conciliación Flujo PM RESICO', 'Ingresos Efectivamente Cobrados / Nominales', det.ingresosNominales],
                ['Conciliación Flujo PM RESICO', '(-) Deducciones Autorizadas Pagadas e Inv. Art. 31', -pmResicoDedFlujo],
                ['Conciliación Flujo PM RESICO', '(=) Utilidad Fiscal antes de PTU', rec.utilidadFiscalAntesPtu],
                ['Conciliación Flujo PM RESICO', '(-) PTU Pagada en el Ejercicio', -rec.ptuPagadaEjercicio],
                ['Conciliación Flujo PM RESICO', '(=) Utilidad / Pérdida Fiscal', rec.utilidadFiscal],
                ['Conciliación Flujo PM RESICO', '(-) Pérdidas Fiscales Aplicadas', -rec.perdidasFiscalesAplicadas],
                ['Conciliación Flujo PM RESICO', '(=) Resultado Fiscal Gravable', rec.resultadoFiscal]
              ]
            : [
                ['Conciliación Contable-Fiscal', 'Utilidad / Pérdida Contable', rec.utilidadContable],
                ['Conciliación Contable-Fiscal', '(+) Ingresos Fiscales No Contables', rec.ingresosFiscalesNoContables],
                ['Conciliación Contable-Fiscal', '(+) Deducciones Contables No Fiscales', rec.deduccionesContablesNoFiscales],
                ['Conciliación Contable-Fiscal', '(-) Deducciones Fiscales No Contables', -rec.deduccionesFiscalesNoContables],
                ['Conciliación Contable-Fiscal', '(-) PTU Pagada en el Ejercicio', -rec.ptuPagadaEjercicio],
                ['Conciliación Contable-Fiscal', '(=) Utilidad / Pérdida Fiscal', rec.utilidadFiscal],
                ['Conciliación Contable-Fiscal', '(-) Pérdidas Fiscales Aplicadas', -rec.perdidasFiscalesAplicadas],
                ['Conciliación Contable-Fiscal', '(=) Resultado Fiscal Gravable', rec.resultadoFiscal]
              ]),
          ['Ajuste Anual por Inflación', 'Promedio Anual de Créditos', inf.promedioCreditos],
          ['Ajuste Anual por Inflación', 'Promedio Anual de Deudas', inf.promedioDeudas],
          ['Ajuste Anual por Inflación', `Efecto (${inf.tipo})`, inf.tipo === 'ACUMULABLE' ? inf.ajusteAcumulable : inf.tipo === 'DEDUCIBLE' ? -inf.ajusteDeducible : 0],
          ['Determinación ISR Anual', 'ISR Anual Causado', det.isrAnualCausado],
          ['Determinación ISR Anual', '(-) Pagos Provisionales Efectuados', -det.pagosProvisionalesEfectuados],
          ['Determinación ISR Anual', '(-) ISR Retenido Acreditable', -det.isrRetenidoAcreditable],
          ['Determinación ISR Anual', det.isrAnualCargoFavor >= 0 ? '(=) ISR Anual a Cargo' : '(=) Saldo a Favor de ISR', det.isrAnualCargoFavor >= 0 ? det.isrACargo : det.isrAFavor],
          ['Determinación ISR Anual', 'PTU por Pagar (10%)', det.ptuPorPagar10Pct],
          ...(!isPmResico
            ? [['Determinación ISR Anual', 'Nuevo Coeficiente de Utilidad', det.nuevoCoeficienteUtilidad.toFixed(4)] as Array<string | number>]
            : []),
          ['CUCA y CUFIN', 'CUCA Final Actualizada', det.cucaFinal],
          ['CUCA y CUFIN', 'CUFIN Final Actualizada', det.cufinFinal]
        ];
    downloadCsvFile(
      `Declaracion_Anual_${data.company.rfc}_${annualTaxData.ejercicio}.csv`,
      ['Sección', 'Concepto', 'Importe / Valor'],
      anualRows
    );
    return 'Declaración Anual exportada en CSV';
  }

  return exportBalanzaCsvOnly({
    company: data.company,
    ejercicio: data.ejercicio,
    periodo: data.periodo,
    trialBalance: data.trialBalance,
    balanzaOptions
  });
}
