import { formatBalanceCutoffLabel } from '../date-utils';
import type {
  AccountWithBalance,
  Company,
  FinancialStatementsResponse,
  FiscalWorkpaperResponse
} from '../types';
import { sumGroupBySatPrefix } from './dashboard.engine';
import {
  computeExecutiveFinancialRatios,
  type ExecutiveFinancialRatios
} from './financial-ratios.engine';
import { getLeafIds } from './financial-reports-helpers';
import { fromCents } from './invariants-and-math';

export interface DeliverableBrandingSummary {
  firmName?: string;
  preparerName?: string;
  auditorName?: string;
  auditorCedula?: string;
  legalRepName?: string;
  legalRepTitle?: string;
  accountantNotes?: string;
}

export const formatDeliverableVerticalPct = (amount: number, base: number): string =>
  !base || Math.abs(base) < 0.01 ? '0.0%' : `${((amount / base) * 100).toFixed(1)}%`;

export function resolveDeliverablePrevMonthTarget(
  year: number,
  period: number
): { year: number; period: number } {
  return period === 1
    ? { year: year - 1, period: 12 }
    : { year, period: Math.min(period - 1, 12) };
}

export function computeIsrSaldoNoAplicado(
  fiscalData: FiscalWorkpaperResponse | null | undefined,
  companyRfc: string
): number {
  if (!fiscalData?.isrProvisional) return 0;
  const { esResico, isrCausado, pagosProvisionalesPrevios, isrRetenidoPeriodo } =
    fiscalData.isrProvisional;
  const isResicoPf = Boolean(esResico) && companyRfc.trim().length === 13;
  const ded = (isResicoPf ? 0 : pagosProvisionalesPrevios) + isrRetenidoPeriodo;
  return ded > isrCausado ? ded - isrCausado : 0;
}

export function sumCashAndBanks101To103Shared(
  trialBalance: readonly AccountWithBalance[]
): number {
  const baseLeaves = getLeafIds(trialBalance);
  const leafIds = new Set(
    trialBalance.filter((a) => a.isAffectable && baseLeaves.has(a.id)).map((a) => a.id)
  );
  const totalCents = ['101', '102', '103'].reduce(
    (sum, prefix) => sum + sumGroupBySatPrefix(trialBalance, leafIds, prefix, 'DEUDORA'),
    0
  );
  return fromCents(totalCents);
}

const isNonZeroAccountRow = (a: AccountWithBalance): boolean =>
  Math.abs(a.initialBalanceComputed) >= 0.01 ||
  Math.abs(a.periodCharges) >= 0.01 ||
  Math.abs(a.periodCredits) >= 0.01 ||
  Math.abs(a.finalBalance) >= 0.01;

const signedBal = (a: AccountWithBalance, expected: 'DEUDORA' | 'ACREEDORA'): number =>
  a.nature === expected ? a.finalBalance : -a.finalBalance;

const signedMes = (a: AccountWithBalance, expected: 'DEUDORA' | 'ACREEDORA'): number =>
  expected === 'ACREEDORA'
    ? a.periodCredits - a.periodCharges
    : a.periodCharges - a.periodCredits;

export function buildResumenEjecutivoCsvRows(params: {
  reportsData: FinancialStatementsResponse;
  fiscalData?: FiscalWorkpaperResponse | null;
  company: Company;
  year: number;
  period: number;
  branding?: Partial<DeliverableBrandingSummary> | null;
  ratios?: ExecutiveFinancialRatios | null;
  selectedSegmentLabel?: string | null;
}): Array<Array<string | number>> {
  const { reportsData, fiscalData, company, year, period, branding, ratios, selectedSegmentLabel } = params;
  const firmHeader = branding?.firmName?.trim() || 'LIBREPAQ PRO ERP';
  const cutoff = formatBalanceCutoffLabel(year, period, `Periodo ${String(period).padStart(2, '0')}`);
  const er = reportsData.incomeStatement;
  const bs = reportsData.balanceSheet;
  const p = er.periodTotals;
  const r = ratios ?? computeExecutiveFinancialRatios(reportsData);
  const fmtR = (val: number | null, suffix: string) =>
    val === null ? 'S/D' : `${val.toFixed(suffix === '%' ? 1 : 2)}${suffix}`;
  const saldoBancos = sumCashAndBanks101To103Shared(reportsData.trialBalance);
  const notes = branding?.accountantNotes?.trim() ||
    `Los estados financieros adjuntos ${cutoff.toLowerCase()} fueron preparados conforme a las Normas de Información Financiera (NIF B-2, B-3, B-4 y B-6).`;

  return [
    ['Membrete', 'Despacho', firmHeader, company.name],
    ['Empresa', 'RFC / Régimen', `${company.rfc} | ${company.regimenFiscal}`, cutoff],
    ...(selectedSegmentLabel
      ? [['Segmento', 'Segmento de Negocio', selectedSegmentLabel, 'Día 17/Bancos/CxC-CxP: Cifras consolidadas a nivel RFC (no segmentables)'] as Array<string | number>]
      : []),
    ['KPI', 'Ventas del Mes', 'Ingresos Netos del Periodo', p?.totalIngresos ?? 0],
    ['KPI', 'Ingresos Netos (Acum. Ejerc.)', 'Acumulado del Ejercicio', er.totalIngresos],
    ['KPI', 'Costos y Gastos (Mes)', 'Costo de Ventas + Gastos Operativos', (p?.totalCostos ?? 0) + (p?.totalGastos ?? 0)],
    ['KPI', 'Costos y Gastos (Acum.)', 'Acumulado del Ejercicio', er.totalCostos + er.totalGastos],
    ['KPI', 'Utilidad Neta (Acum. Ejerc.)', 'Resultado Neto Contable (NIF B-3)', er.utilidadNeta],
    ['KPI', 'Efectivo y Bancos (101–103)', 'Disponibilidades al Cierre', saldoBancos],
    ['KPI', 'Total Activo (NIF B-6)', 'Situación Financiera', bs.totalActivo],
    ['KPI', 'Obligación SAT Día 17', 'Estimación Línea de Captura', fiscalData?.resumenLineaCapturaSat.totalEstimadoDia17 ?? 0],
    ['NIF A-3', 'Razón de Liquidez (Circulante)', 'Activo Circulante / Pasivo Corto Plazo', fmtR(r.razonCirculante, 'x')],
    ['NIF A-3', 'Prueba Ácida', '(Activo Circulante - Inventarios) / Pasivo CP', fmtR(r.pruebaAcida, 'x')],
    ['NIF A-3', 'Capital de Trabajo Neto', 'Activo Circulante - Pasivo Corto Plazo', r.capitalTrabajoNeto],
    ['NIF A-3', 'Nivel de Endeudamiento', 'Pasivo Total / Activo Total', fmtR(r.endeudamientoPct, '%')],
    ['NIF A-3', 'Apalancamiento Financiero', 'Pasivo Total / Capital Contable', fmtR(r.apalancamiento, 'x')],
    ['NIF A-3', 'Margen Bruto (NIF B-3)', 'Utilidad Bruta / Ventas Netas', fmtR(r.margenBrutoPct, '%')],
    ['NIF A-3', 'Margen Operativo (NIF B-3)', 'Utilidad de Operación / Ventas Netas', fmtR(r.margenOperativoPct, '%')],
    ['NIF A-3', 'Margen Neto (NIF B-3)', 'Utilidad Neta / Ventas Netas', fmtR(r.margenNetoPct, '%')],
    ['NIF A-3', 'Rendimiento s/Capital (ROE)', 'Utilidad Neta / Capital Contable', fmtR(r.roePct, '%')],
    ['Notas', 'Notas del Contador Público', '', notes],
    ['Firmas', 'Elaboró', branding?.preparerName?.trim() || 'Auxiliar Contable', ''],
    ['Firmas', 'Revisó / Dictaminó', branding?.auditorName?.trim() || '', branding?.auditorCedula?.trim() || ''],
    ['Firmas', 'Autorizó', branding?.legalRepName?.trim() || '', branding?.legalRepTitle?.trim() || '']
  ];
}

export function buildBalanzaCsvRows(
  trialBalance: readonly AccountWithBalance[],
  hideZeroAccounts = false
): Array<Array<string | number>> {
  const rows = hideZeroAccounts ? trialBalance.filter(isNonZeroAccountRow) : trialBalance;
  return rows.map((r) => [
    r.code, r.name, r.satGroupCode, r.nature, r.level,
    r.initialBalanceComputed, r.periodCharges, r.periodCredits, r.finalBalance
  ]);
}

export function buildEstadoResultadosCsvRows(params: {
  reportsData: FinancialStatementsResponse;
  prevMonthIncomeStatement?: FinancialStatementsResponse['incomeStatement'] | null;
  period: number;
  hideZeroAccounts?: boolean;
  formatVerticalPct?: (amount: number, base: number) => string;
}): Array<Array<string | number>> {
  const {
    reportsData,
    prevMonthIncomeStatement,
    period,
    hideZeroAccounts = false,
    formatVerticalPct = formatDeliverableVerticalPct
  } = params;
  const er = reportsData.incomeStatement;
  const p = er.periodTotals;
  const pm = prevMonthIncomeStatement?.periodTotals;
  const utilOp = er.utilidadOperativa ?? er.utilidadBruta - er.totalGastos;
  const rifNeto = er.rifNeto ?? 0;
  const uai = er.utilidadAntesImpuestos ?? utilOp + rifNeto;
  const totalIsr = er.totalIsr ?? 0;
  const safePct = (val: number) =>
    !er.totalIngresos || Math.abs(er.totalIngresos) < 0.01 ? '0.0%' : formatVerticalPct(val, er.totalIngresos);
  const safeMesPct = (val: number) =>
    !(p?.totalIngresos) || Math.abs(p.totalIngresos) < 0.01 ? '0.0%' : formatVerticalPct(val, p.totalIngresos);
  const momPct = (cur: number, prev: number) =>
    period === 13 ? 'N/A — Cierre' : Math.abs(prev) < 0.01 ? 'N/A' : `${(((cur - prev) / Math.abs(prev)) * 100).toFixed(1)}%`;

  const prevMap = new Map<string, AccountWithBalance>();
  if (prevMonthIncomeStatement) {
    for (const grp of [
      prevMonthIncomeStatement.ingresos, prevMonthIncomeStatement.costos,
      prevMonthIncomeStatement.gastos, prevMonthIncomeStatement.rifProductos ?? [],
      prevMonthIncomeStatement.rifGastos ?? [], prevMonthIncomeStatement.isrEjercicio ?? []
    ]) {
      for (const a of grp) prevMap.set(a.code, a);
    }
  }
  const filterEr = (list: AccountWithBalance[], expected: 'DEUDORA' | 'ACREEDORA') =>
    hideZeroAccounts
      ? list.filter((a) => {
          const prevAcc = prevMap.get(a.code);
          return Math.abs(a.finalBalance) >= 0.01 || Math.abs(signedMes(a, expected)) >= 0.01 || Math.abs(prevAcc ? signedMes(prevAcc, expected) : 0) >= 0.01;
        })
      : list;
  const mapEr = (rubro: string, a: AccountWithBalance, expected: 'DEUDORA' | 'ACREEDORA') => {
    const mes = signedMes(a, expected);
    const prevMes = prevMap.get(a.code) ? signedMes(prevMap.get(a.code)!, expected) : 0;
    const ytd = signedBal(a, expected);
    return [rubro, a.code, a.name, mes, safeMesPct(mes), prevMes, momPct(mes, prevMes), ytd, safePct(ytd)];
  };
  const subRow = (rubro: string, label: string, m: number, pmVal: number, y: number) =>
    [rubro, '', label, m, safeMesPct(m), pmVal, momPct(m, pmVal), y, safePct(y)];

  return [
    ...filterEr(er.ingresos, 'ACREEDORA').map((a) => mapEr('INGRESOS', a, 'ACREEDORA')),
    subRow('TOTAL INGRESOS', 'Ventas Netas del Periodo', p?.totalIngresos ?? 0, pm?.totalIngresos ?? 0, er.totalIngresos),
    ...filterEr(er.costos, 'DEUDORA').map((a) => mapEr('COSTOS', a, 'DEUDORA')),
    subRow('TOTAL COSTOS', 'Costo de Ventas', p?.totalCostos ?? 0, pm?.totalCostos ?? 0, er.totalCostos),
    subRow('UTILIDAD BRUTA', 'Utilidad Bruta Operativa', p?.utilidadBruta ?? 0, pm?.utilidadBruta ?? 0, er.utilidadBruta),
    ...filterEr(er.gastos, 'DEUDORA').map((a) => mapEr('GASTOS', a, 'DEUDORA')),
    subRow('TOTAL GASTOS', 'Gastos Generales de Operación', p?.totalGastos ?? 0, pm?.totalGastos ?? 0, er.totalGastos),
    subRow('UTILIDAD OPERACION', 'Utilidad de Operación (NIF B-3)', p?.utilidadOperativa ?? 0, pm?.utilidadOperativa ?? 0, utilOp),
    ...filterEr(er.rifProductos ?? [], 'ACREEDORA').map((a) => mapEr('RIF PRODUCTOS', a, 'ACREEDORA')),
    ...filterEr(er.rifGastos ?? [], 'DEUDORA').map((a) => mapEr('RIF GASTOS', a, 'DEUDORA')),
    subRow('RIF NETO', 'Resultado Integral de Financiamiento', p?.rifNeto ?? 0, pm?.rifNeto ?? 0, rifNeto),
    subRow('UAI', 'Utilidad antes de Impuestos', p?.utilidadAntesImpuestos ?? 0, pm?.utilidadAntesImpuestos ?? 0, uai),
    ...filterEr(er.isrEjercicio ?? [], 'DEUDORA').map((a) => mapEr('ISR EJERCICIO', a, 'DEUDORA')),
    ...(totalIsr !== 0 || (er.isrEjercicio && er.isrEjercicio.length > 0)
      ? [subRow('PROVISION ISR', 'Provisión ISR del Ejercicio (NIF D-4)', p?.totalIsr ?? 0, pm?.totalIsr ?? 0, totalIsr)]
      : []),
    subRow('UTILIDAD NETA', 'Utilidad Neta del Ejercicio (NIF B-3)', p?.utilidadNeta ?? 0, pm?.utilidadNeta ?? 0, er.utilidadNeta)
  ];
}

export function buildBalanceGeneralCsvRows(
  reportsData: FinancialStatementsResponse,
  hideZeroAccounts = false
): Array<Array<string | number>> {
  const bs = reportsData.balanceSheet;
  const nif = bs.nifB6;
  const fZero = (list: AccountWithBalance[]) =>
    hideZeroAccounts ? list.filter((a) => Math.abs(a.finalBalance) >= 0.01) : list;
  const capGanadoRows = fZero(nif?.capitalGanado ?? []);
  const hasPrior305InCapGanado = capGanadoRows.some((a) => a.code.startsWith('305-'));

  return [
    ...fZero(nif?.activoCirculante ?? bs.activos).map((a) => ['ACTIVO CIRCULANTE', a.code, a.name, signedBal(a, 'DEUDORA')]),
    ...fZero(nif?.activoNoCirculante ?? []).map((a) => ['ACTIVO NO CIRCULANTE', a.code, a.name, signedBal(a, 'DEUDORA')]),
    ['TOTAL ACTIVO', '100', 'Total Activo (NIF B-6)', bs.totalActivo],
    ...fZero(nif?.pasivoCortoPlazo ?? bs.pasivos).map((a) => ['PASIVO CORTO PLAZO', a.code, a.name, signedBal(a, 'ACREEDORA')]),
    ...fZero(nif?.pasivoLargoPlazo ?? []).map((a) => ['PASIVO LARGO PLAZO', a.code, a.name, signedBal(a, 'ACREEDORA')]),
    ['TOTAL PASIVO', '200', 'Total Pasivo', bs.totalPasivo],
    ...fZero(nif?.capitalContribuido ?? bs.capital).map((a) => ['CAPITAL CONTRIBUIDO', a.code, a.name, signedBal(a, 'ACREEDORA')]),
    ...capGanadoRows.map((a) => [
      'CAPITAL GANADO',
      a.code,
      a.code.startsWith('305-') ? `${a.name} (Pendiente traspaso de Asamblea — ejercicio anterior)` : a.name,
      signedBal(a, 'ACREEDORA')
    ]),
    [
      'UTILIDAD EJERCICIO',
      hasPrior305InCapGanado ? 'NIF B-3' : '305-01-001',
      hasPrior305InCapGanado ? 'Resultado del Ejercicio en Curso' : 'Resultado del Ejercicio Actual',
      bs.utilidadEjercicio
    ],
    ['TOTAL CAPITAL', '300', 'Total Capital Contable', bs.totalPasivoMasCapital - bs.totalPasivo],
    ['PASIVO + CAPITAL', '', 'Suma Pasivo y Capital Contable', bs.totalPasivoMasCapital]
  ];
}

export function buildPapelFiscalCsvRows(
  company: Company,
  fiscalData: FiscalWorkpaperResponse
): Array<Array<string | number>> {
  const isr = fiscalData.isrProvisional;
  const iva = fiscalData.ivaDefinitivo;
  const cap = fiscalData.resumenLineaCapturaSat;
  const isPersonaFisica = company.rfc.trim().length === 13;
  const isResico = isr.esResico;
  const isResicoPf = isResico && isPersonaFisica;
  const isResicoPm = isResico && !isPersonaFisica;
  const isPfGeneral = isPersonaFisica && !isResico;
  const dedAcum = isr.deduccionesAcumuladasEjercicio ?? isr.deduccionesAutorizadasPeriodo;

  const isrRows: Array<Array<string | number>> = [
    ['Régimen Fiscal', company.regimenFiscal, ''],
    [
      'Ingresos Cobrados / Nominales Periodo',
      isResicoPf ? 'Art. 113-E LISR (Flujo Mensual)' : isResico ? 'Flujo de Efectivo RESICO' : isPfGeneral ? 'Art. 106 LISR' : 'Art. 16 / 17 LISR',
      isr.ingresosPeriodo
    ],
    ...(!isResicoPf
      ? [['Ingresos Acumulados del Ejercicio', 'Acumulado Anual', isr.ingresosAcumuladosEjercicio] as Array<string | number>]
      : [])
  ];

  if (isResicoPm || isPfGeneral) {
    isrRows.push(
      ['(-) Deducciones Autorizadas Periodo', 'Flujo de Efectivo', -isr.deduccionesAutorizadasPeriodo],
      ['(-) Deducciones Acumuladas Ejercicio', 'Acumulado Anual', -dedAcum],
      ...((isr.ptuPagadaAplicada ?? 0) > 0
        ? [['(-) PTU Pagada Deducible', 'Art. 14 / 106 LISR', -(isr.ptuPagadaAplicada ?? 0)] as Array<string | number>]
        : []),
      ['(=) Utilidad Fiscal (Ingresos - Deducciones)', 'Base Gravable', isr.utilidadFiscalEstimada]
    );
  } else if (!isResicoPf) {
    isrRows.push(
      ['Coeficiente de Utilidad Aplicado', 'Art. 14 LISR', (isr.coeficienteUtilidadAplicado * 100).toFixed(4) + '%'],
      ...((isr.ptuPagadaAplicada ?? 0) > 0
        ? [['(-) PTU Pagada Deducible', 'Art. 14 / 106 LISR', -(isr.ptuPagadaAplicada ?? 0)] as Array<string | number>]
        : []),
      ['Utilidad Fiscal Estimada', 'Base Gravable', isr.utilidadFiscalEstimada]
    );
  }

  if (!isResicoPf) isrRows.push(['(-) Pérdidas Fiscales Aplicadas', 'Art. 57 LISR', -isr.perdidasFiscalesAplicadas]);

  isrRows.push(
    ['(=) Base Gravable ISR', isResicoPf ? 'Art. 113-E LISR (Mensual)' : isPfGeneral ? 'Tarifa Art. 106 LISR' : 'Base Gravable ISR', isr.baseGravableIsr],
    [
      'ISR Causado Periodo',
      isResicoPf ? `RESICO PF Mensual Tasa ${isr.tasaIsrPct}%` : isResico ? `RESICO Tasa ${isr.tasaIsrPct}%` : isPfGeneral ? 'Tarifa Art. 106 LISR' : `Tasa ${isr.tasaIsrPct}% Art. 9 LISR`,
      isr.isrCausado
    ]
  );

  if (!isResicoPf) isrRows.push(['(-) Pagos Provisionales Previos', 'Acreditamiento', -isr.pagosProvisionalesPrevios]);

  isrRows.push(
    ['(-) ISR Retenido por Terceros', 'Acreditamiento', -isr.isrRetenidoPeriodo],
    ['(=) ISR Neto a Pagar Periodo', 'Línea de Captura Día 17', isr.isrNetoAPagar],
    ['Actos Gravados Cobrados', 'Art. 1 LIVA', iva.actosGravadosCobrado16],
    ['IVA Trasladado Cobrado', 'Art. 1-B LIVA', iva.ivaTrasladadoCobrado],
    ['(-) IVA Acreditable Pagado', 'Art. 4 / 5 LIVA', -iva.ivaAcreditablePagado],
    ['(-) IVA Retenido Acreditable (por Clientes)', 'Art. 1-A LIVA', -(iva.ivaRetenidoAcreditable ?? 0)],
    ['(-) Saldo a Favor IVA Anterior Acreditado', 'Art. 6 LIVA', -iva.saldoFavorIvaAcreditable],
    ['(=) IVA Neto a Pagar', 'Art. 5-D LIVA', iva.ivaNetoAPagar],
    ['Retenciones de ISR por Enterar', 'Art. 96 / 106 / 113-J LISR', cap.retencionesIsrPorEnterar],
    ['Retenciones de IVA por Enterar', 'Art. 1-A LIVA', cap.retencionesIvaPorEnterar],
    ['TOTAL ESTIMADO DÍA 17 (ISR + IVA + Retenciones)', 'Línea de Captura SAT', cap.totalEstimadoDia17]
  );

  return isrRows;
}
