import { sumCashAndBanks101To103 } from '../../../shared/engine/deliverables-financial-statements';
import { formatCurrency } from '../../../lib/formatters';
import { formatBalanceCutoffLabel } from '../../../shared/date-utils';
import { computeExecutiveFinancialRatios } from '../../../shared/engine/financial-ratios.engine';
import type { Company, FinancialStatementsResponse, FiscalWorkpaperResponse } from '../../../shared/types';
import { PortadaIndicadores } from './PortadaIndicadores';

interface DeliverableCoverAndRatiosDocProps {
  company: Company;
  year: number;
  period: number;
  mesNombre: string;
  firmName: string;
  preparerName?: string;
  logoDataUrl?: string;
  accountantNotes?: string;
  issuanceCity?: string;
  issuanceDate: string;
  reportsData: FinancialStatementsResponse;
  fiscalData?: FiscalWorkpaperResponse | null;
  auditorName: string;
  auditorCedula: string;
  legalRepName: string;
  legalRepTitle: string;
  selectedSegmentLabel?: string | null;
}

const fmtRatio = (val: number | null, suffix: string) =>
  val === null ? 'S/D' : `${val.toFixed(suffix === '%' ? 1 : 2)}${suffix}`;

export function prepararIndicadores({
  company, year, period, mesNombre, firmName, preparerName, logoDataUrl,
  accountantNotes, issuanceCity, issuanceDate, reportsData, fiscalData,
  auditorName, auditorCedula, legalRepName, legalRepTitle, selectedSegmentLabel
}: DeliverableCoverAndRatiosDocProps) {
  const ratios = computeExecutiveFinancialRatios(reportsData);
  const cutoff = formatBalanceCutoffLabel(year, period, mesNombre);
  const er = reportsData.incomeStatement;
  const bs = reportsData.balanceSheet;
  const p = er.periodTotals;
  const saldoEfectivoBancos = sumCashAndBanks101To103(reportsData.trialBalance);
  const gastosMes = (p?.totalCostos ?? 0) + (p?.totalGastos ?? 0);
  const gastosAcum = er.totalCostos + er.totalGastos;

  const kpiCards = [
    { label: 'Ventas del Mes', val: formatCurrency(p?.totalIngresos ?? 0), tone: 'text-blue-900' },
    { label: 'Ingresos Netos (Acum. Ejerc.)', val: formatCurrency(er.totalIngresos), tone: 'text-slate-900' },
    { label: 'Costos y Gastos (Mes)', val: formatCurrency(gastosMes), tone: 'text-slate-800' },
    { label: 'Costos y Gastos (Acum.)', val: formatCurrency(gastosAcum), tone: 'text-slate-700' },
    { label: er.utilidadNeta < 0 ? 'Pérdida Neta (Acum. Ejerc.)' : 'Utilidad Neta (Acum. Ejerc.)', val: formatCurrency(er.utilidadNeta), tone: er.utilidadNeta < 0 ? 'text-red-700' : 'text-emerald-800' },
    { label: 'Efectivo y Bancos (101–103)', val: formatCurrency(saldoEfectivoBancos), tone: 'text-emerald-800' },
    { label: 'Total Activo (NIF B-6)', val: formatCurrency(bs.totalActivo), tone: 'text-blue-900' },
    { label: 'Obligación SAT Día 17', val: fiscalData ? formatCurrency(fiscalData.resumenLineaCapturaSat.totalEstimadoDia17) : 'No disponible', tone: 'text-amber-800' }
  ];

  const chartItems = [
    { label: 'Ingresos Acum.', value: Math.max(0, er.totalIngresos), color: '#1d4ed8' },
    { label: 'Costos + Gastos', value: Math.max(0, gastosAcum), color: '#64748b' },
    { label: er.utilidadNeta < 0 ? 'Pérdida Neta' : 'Utilidad Neta', value: er.utilidadNeta, color: er.utilidadNeta < 0 ? '#b91c1c' : '#047857' }
  ];
  const chartMax = Math.max(1, ...chartItems.map((i) => Math.abs(i.value)));
  const dia17 = fiscalData?.resumenLineaCapturaSat;

  const ratioRows = [
    { name: 'Razón de Liquidez (Circulante)', formula: 'Activo Circulante / Pasivo Corto Plazo', value: fmtRatio(ratios.razonCirculante, 'x'), note: 'Capacidad de pago inmediato' },
    { name: 'Prueba Ácida', formula: '(Activo Circulante − Inventarios) / Pasivo CP', value: fmtRatio(ratios.pruebaAcida, 'x'), note: 'Liquidez sin depender de inventario' },
    { name: 'Capital de Trabajo Neto', formula: 'Activo Circulante − Pasivo Corto Plazo', value: formatCurrency(ratios.capitalTrabajoNeto), note: 'Colchón operativo de corto plazo' },
    { name: 'Nivel de Endeudamiento', formula: 'Pasivo Total / Activo Total', value: fmtRatio(ratios.endeudamientoPct, '%'), note: 'Proporción financiada por terceros' },
    { name: 'Apalancamiento Financiero', formula: 'Pasivo Total / Capital Contable', value: fmtRatio(ratios.apalancamiento, 'x'), note: 'Relación deuda vs patrimonio' },
    { name: 'Margen Bruto (NIF B-3)', formula: 'Utilidad Bruta / Ventas Netas', value: fmtRatio(ratios.margenBrutoPct, '%'), note: 'Rentabilidad directa tras costo' },
    { name: 'Margen Operativo (NIF B-3)', formula: 'Utilidad de Operación / Ventas Netas', value: fmtRatio(ratios.margenOperativoPct, '%'), note: 'Eficiencia operativa antes de RIF/ISR' },
    { name: 'Margen Neto (NIF B-3)', formula: 'Utilidad Neta / Ventas Netas', value: fmtRatio(ratios.margenNetoPct, '%'), note: 'Rendimiento final para socios' },
    { name: 'Rendimiento s/Capital (ROE)', formula: 'Utilidad Neta / Capital Contable', value: fmtRatio(ratios.roePct, '%'), note: 'Retorno patrimonial acumulado' }
  ];

  return {
    company, year, period, firmName, preparerName, logoDataUrl, accountantNotes, issuanceCity,
    issuanceDate, auditorName, auditorCedula, legalRepName, legalRepTitle,
    selectedSegmentLabel, cutoff, kpiCards, chartItems, chartMax, dia17, ratioRows
  };
}

export function DeliverableCoverAndRatiosDoc(props: DeliverableCoverAndRatiosDocProps) {
  const estado = prepararIndicadores(props);
  return <PortadaIndicadores {...estado} />;
}
