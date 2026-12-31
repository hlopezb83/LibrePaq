import { sumCashAndBanks101To103 } from '../../../shared/engine/deliverables-financial-statements';
import { formatCurrency } from '../../../lib/formatters';
import type {
  Company,
  CxcCxpAgingResponse,
  FinancialStatementsResponse,
  FiscalWorkpaperResponse
} from '../../../shared/types';
import type { ExtendedFinancialStatementsResponse } from '../../../shared/types/extended-statements.types';

const fmtMomDelta = (cur: number, prev: number, periodo?: number): string => {
  if (periodo === 13) return 'N/A — Cierre';
  if (Math.abs(prev) < 0.01) return 'N/A';
  const pct = ((cur - prev) / Math.abs(prev)) * 100;
  return `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
};

export function generateDeliverableSummaryText({
  company,
  year,
  mesNombre,
  issuanceCity,
  issuanceDate,
  firmName,
  auditorName,
  auditorCedula,
  legalRepName,
  legalRepTitle,
  reportsData,
  fiscalData,
  formatVerticalPct,
  accountantNotes,
  prevMonthEr,
  agingData,
  extendedStatements,
  efectivoBancos,
  selectedSegmentLabel
}: {
  company: Company;
  year: number;
  mesNombre: string;
  issuanceCity: string;
  issuanceDate: string;
  firmName: string;
  auditorName: string;
  auditorCedula: string;
  legalRepName: string;
  legalRepTitle: string;
  reportsData: FinancialStatementsResponse | null | undefined;
  fiscalData: FiscalWorkpaperResponse | null | undefined;
  formatVerticalPct: (amount: number, base: number) => string;
  accountantNotes?: string;
  prevMonthEr?: FinancialStatementsResponse['incomeStatement'] | null;
  agingData?: CxcCxpAgingResponse | null;
  extendedStatements?: ExtendedFinancialStatementsResponse | null;
  efectivoBancos?: number;
  selectedSegmentLabel?: string | null;
}): string {
  if (!reportsData) return '';

  const isrNeto = fiscalData?.isrProvisional.isrNetoAPagar ?? 0;
  const ivaNeto = fiscalData?.ivaDefinitivo.ivaNetoAPagar ?? 0;
  const retIsr = fiscalData?.resumenLineaCapturaSat.retencionesIsrPorEnterar ?? 0;
  const retIva = fiscalData?.resumenLineaCapturaSat.retencionesIvaPorEnterar ?? 0;
  const totalDia17 = fiscalData?.resumenLineaCapturaSat.totalEstimadoDia17 ?? 0;
  const er = reportsData.incomeStatement;
  const p = er.periodTotals;
  const pm = prevMonthEr?.periodTotals;
  const isLoss = er.utilidadNeta < 0;
  const isPeriodLoss = (p?.utilidadNeta ?? 0) < 0;
  const isBalanced =
    Math.abs(reportsData.balanceSheet.totalActivo - reportsData.balanceSheet.totalPasivoMasCapital) < 0.05;
  const totalIsrEjercicio = er.totalIsr ?? 0;
  const hasCashInfo = efectivoBancos !== undefined || reportsData.trialBalance.length > 0;
  const saldoEfectivo = efectivoBancos ?? (hasCashInfo ? sumCashAndBanks101To103(reportsData.trialBalance) : 0);

  return [
    `================================================================================`,
    `RESUMEN EJECUTIVO DE CIERRE CONTABLE Y FISCAL`,
    `EMPRESA: ${company.name} (${company.rfc})`,
    `PERIODO: ${mesNombre} ${year} | RÉGIMEN: ${company.regimenFiscal}`,
    ...(selectedSegmentLabel?.trim()
      ? [`SEGMENTO: ${selectedSegmentLabel.trim()} (Día 17 / Bancos / CxC-CxP consolidados a nivel RFC)`]
      : []),
    `FECHA DE EMISIÓN: ${issuanceCity}, a ${issuanceDate}`,
    `DESPACHO: ${firmName}`,
    `--------------------------------------------------------------------------------`,
    `1. ESTADO DE RESULTADOS INTEGRAL (NIF B-3):`,
    ...(p
      ? [
          `   • RESULTADO DEL MES (${mesNombre}):`,
          `     - Ingresos Netos (Mes):      ${formatCurrency(p.totalIngresos)}${pm ? ` (Var. MoM: ${fmtMomDelta(p.totalIngresos, pm.totalIngresos, reportsData.periodo)})` : ''}`,
          `     - Costo de Ventas (Mes):     ${formatCurrency(p.totalCostos)}`,
          `     - Utilidad Bruta (Mes):      ${formatCurrency(p.utilidadBruta)} (Margen: ${formatVerticalPct(p.utilidadBruta, p.totalIngresos)})`,
          `     - Gastos de Operación (Mes): ${formatCurrency(p.totalGastos)}`,
          `     - Utilidad Operativa (Mes):  ${formatCurrency(p.utilidadOperativa)}`,
          `     - RIF Neto (Mes):            ${formatCurrency(p.rifNeto)}`,
          ...(p.totalIsr > 0 ? [`     - Provisión ISR (Mes):       ${formatCurrency(p.totalIsr)}`] : []),
          `     - ${isPeriodLoss ? 'PÉRDIDA' : 'UTILIDAD'} NETA DEL MES:    ${formatCurrency(p.utilidadNeta)} (Margen Neto: ${formatVerticalPct(p.utilidadNeta, p.totalIngresos)}${pm ? `, Var. MoM: ${fmtMomDelta(p.utilidadNeta, pm.utilidadNeta, reportsData.periodo)}` : ''})`
        ]
      : []),
    `   • ACUMULADO DEL EJERCICIO (YTD):`,
    `     - Ingresos Netos (Acum.):    ${formatCurrency(er.totalIngresos)}`,
    `     - Costo de Ventas (Acum.):   ${formatCurrency(er.totalCostos)}`,
    `     - Utilidad Bruta (Acum.):    ${formatCurrency(er.utilidadBruta)} (Margen: ${formatVerticalPct(er.utilidadBruta, er.totalIngresos)})`,
    `     - Gastos de Operación (Acum.): ${formatCurrency(er.totalGastos)}`,
    `     - Utilidad de Operación (Acum.): ${formatCurrency(er.utilidadOperativa ?? (er.utilidadBruta - er.totalGastos))}`,
    `     - RIF Neto (702 - 701, Acum.): ${formatCurrency(er.rifNeto ?? 0)}`,
    ...(totalIsrEjercicio > 0
      ? [`     - Provisión ISR Ejercicio:   ${formatCurrency(totalIsrEjercicio)}`]
      : []),
    `     - ${isLoss ? 'PÉRDIDA' : 'UTILIDAD'} NETA ACUMULADA (YTD): ${formatCurrency(er.utilidadNeta)} (Margen Neto: ${formatVerticalPct(er.utilidadNeta, er.totalIngresos)})`,
    `--------------------------------------------------------------------------------`,
    `2. SITUACIÓN FINANCIERA (NIF B-6):`,
    ...(hasCashInfo ? [`   • Efectivo y Bancos (101–103): ${formatCurrency(saldoEfectivo)}`] : []),
    `   • Total Activo:                ${formatCurrency(reportsData.balanceSheet.totalActivo)}`,
    `   • Total Pasivo:                ${formatCurrency(reportsData.balanceSheet.totalPasivo)}`,
    `   • Capital Contable:            ${formatCurrency(reportsData.balanceSheet.totalCapitalBase + reportsData.balanceSheet.utilidadEjercicio)}`,
    `   • Comprobación (A = P + C):     ${formatCurrency(reportsData.balanceSheet.totalActivo)} ${isBalanced ? '=' : '≠'} ${formatCurrency(reportsData.balanceSheet.totalPasivoMasCapital)} ${isBalanced ? '✔' : '⚠ Diferencia'}`,
    ...(extendedStatements
      ? [`   • Flujo Neto Operación (B-2):  ${formatCurrency(extendedStatements.cashFlow.flujoNetoOperacion)}`]
      : []),
    ...(agingData
      ? [
          `   • Cartera CxC (${agingData.cxcItems.length} doctos):   ${formatCurrency(agingData.cxcTotal)}`,
          `   • Cartera CxP (${agingData.cxpItems.length} doctos):   ${formatCurrency(agingData.cxpTotal)}`
        ]
      : []),
    `--------------------------------------------------------------------------------`,
    `3. ESTIMACIÓN FISCAL DÍA 17 (SAT):`,
    `   • ISR Pago Provisional:        ${formatCurrency(isrNeto)}`,
    `   • IVA Definitivo:              ${formatCurrency(ivaNeto)}`,
    `   • Retenciones ISR por Enterar: ${formatCurrency(retIsr)}`,
    `   • Retenciones IVA por Enterar: ${formatCurrency(retIva)}`,
    `   • Total Línea de Captura:      ${formatCurrency(totalDia17)}`,
    ...(accountantNotes?.trim() ? [`--------------------------------------------------------------------------------`, `NOTAS DEL CONTADOR:`, accountantNotes.trim()] : []),
    `--------------------------------------------------------------------------------`,
    `Dictaminó: ${auditorName} (${auditorCedula})`,
    `Autorizó:  ${legalRepName} (${legalRepTitle})`,
    `================================================================================`
  ].join('\n');
}
