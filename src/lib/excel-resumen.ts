import { type SheetData } from 'write-excel-file/browser';
import { formatBalanceCutoffLabel } from '../shared/date-utils';
import { computeExecutiveFinancialRatios, type ExecutiveFinancialRatios } from '../shared/engine/financial-ratios.engine';
import type { Company, FinancialStatementsResponse, FiscalWorkpaperResponse } from '../shared/types';
import { buildSignatureFooterRows, xNum, xStr } from './excel-celdas';
import { sumCashAndBanks101To103 } from '../shared/engine/deliverables-financial-statements';
import type { DeliverableBrandingConfig } from './supabase/supabase-deliverables-branding';

export interface ExecutiveDeliverableKpis {
  ventasMes?: number;
  ingresosAcumulados?: number;
  costosGastosMes?: number;
  costosGastosAcumulados?: number;
  utilidadNeta?: number;
  saldoBancos?: number;
  totalActivo?: number;
  obligacionDia17?: number;
}

const fmtRatioVal = (val: number | null, suffix: string): string =>
  val === null ? 'S/D' : `${val.toFixed(suffix === '%' ? 1 : 2)}${suffix}`;

export function resolveKpisFromReports(
  reportsData: FinancialStatementsResponse,
  fiscalData: FiscalWorkpaperResponse | null | undefined,
  kpis?: ExecutiveDeliverableKpis | null
): Required<ExecutiveDeliverableKpis> {
  const er = reportsData.incomeStatement;
  const bs = reportsData.balanceSheet;
  const p = er.periodTotals;
  const defaultSaldoBancos = sumCashAndBanks101To103(reportsData.trialBalance);

  return {
    ventasMes: kpis?.ventasMes ?? (p?.totalIngresos ?? 0),
    ingresosAcumulados: kpis?.ingresosAcumulados ?? er.totalIngresos,
    costosGastosMes: kpis?.costosGastosMes ?? ((p?.totalCostos ?? 0) + (p?.totalGastos ?? 0)),
    costosGastosAcumulados: kpis?.costosGastosAcumulados ?? (er.totalCostos + er.totalGastos),
    utilidadNeta: kpis?.utilidadNeta ?? er.utilidadNeta,
    saldoBancos: kpis?.saldoBancos ?? defaultSaldoBancos,
    totalActivo: kpis?.totalActivo ?? bs.totalActivo,
    obligacionDia17: kpis?.obligacionDia17 ?? (fiscalData?.resumenLineaCapturaSat.totalEstimadoDia17 ?? 0)
  };
}

export function buildResumenEjecutivoSheetData(params: {
  reportsData: FinancialStatementsResponse;
  fiscalData: FiscalWorkpaperResponse | null | undefined;
  company: Company;
  year: number;
  period: number;
  mesLabel: string;
  branding?: Partial<DeliverableBrandingConfig> | null;
  kpis?: ExecutiveDeliverableKpis | null;
  ratios?: ExecutiveFinancialRatios | null;
  selectedSegmentLabel?: string | null;
}): SheetData {
  const { reportsData, fiscalData, company, year, period, mesLabel, branding, kpis, ratios, selectedSegmentLabel } = params;
  const firmHeader = branding?.firmName?.trim() || 'LIBREPAQ PRO ERP';
  const cutoff = formatBalanceCutoffLabel(year, period, mesLabel);
  const resolvedKpis = resolveKpisFromReports(reportsData, fiscalData, kpis);
  const r = ratios ?? computeExecutiveFinancialRatios(reportsData);
  const defaultNotes = `Los estados financieros adjuntos ${cutoff.toLowerCase()} fueron preparados conforme a las Normas de Información Financiera (NIF B-2, B-3, B-4 y B-6) y conciliados contra los CFDI 4.0 vigentes en la Bóveda ADD y la Cédula de Impuestos Federales Día 17.`;
  const notes = branding?.accountantNotes?.trim() || defaultNotes;

  const kpiRows: SheetData = ([
    ['Ventas del Mes', 'Ingresos Netos del Periodo', resolvedKpis.ventasMes, false],
    ['Ingresos Netos (Acum. Ejerc.)', 'Acumulado del Ejercicio', resolvedKpis.ingresosAcumulados, false],
    ['Costos y Gastos (Mes)', 'Costo de Ventas + Gastos Operativos', resolvedKpis.costosGastosMes, false],
    ['Costos y Gastos (Acum.)', 'Acumulado del Ejercicio', resolvedKpis.costosGastosAcumulados, false],
    [resolvedKpis.utilidadNeta < 0 ? 'Pérdida Neta (Acum. Ejerc.)' : 'Utilidad Neta (Acum. Ejerc.)', 'Resultado Neto Contable (NIF B-3)', resolvedKpis.utilidadNeta, true],
    ['Efectivo y Bancos (101–103)', 'Disponibilidades al Cierre', resolvedKpis.saldoBancos, false],
    ['Total Activo (NIF B-6)', 'Situación Financiera', resolvedKpis.totalActivo, true],
    ['Obligación SAT Día 17', 'Estimación Total Línea de Captura', fiscalData || kpis?.obligacionDia17 != null ? resolvedKpis.obligacionDia17 : null, true]
  ] as const).map(([label, ref, val, bold]) => [xStr(label), xStr(ref), val === null ? xStr('No disponible') : xNum(val, bold)]);

  const ratioRows: SheetData = ([
    ['Razón de Liquidez (Circulante)', 'Activo Circulante / Pasivo Corto Plazo', fmtRatioVal(r.razonCirculante, 'x'), 'Capacidad de pago inmediato'],
    ['Prueba Ácida', '(Activo Circulante − Inventarios) / Pasivo CP', fmtRatioVal(r.pruebaAcida, 'x'), 'Liquidez sin depender de inventario'],
    ['Capital de Trabajo Neto', 'Activo Circulante − Pasivo Corto Plazo', null, 'Colchón operativo de corto plazo'],
    ['Nivel de Endeudamiento', 'Pasivo Total / Activo Total', fmtRatioVal(r.endeudamientoPct, '%'), 'Proporción financiada por terceros'],
    ['Apalancamiento Financiero', 'Pasivo Total / Capital Contable', fmtRatioVal(r.apalancamiento, 'x'), 'Relación deuda vs patrimonio'],
    ['Margen Bruto (NIF B-3)', 'Utilidad Bruta / Ventas Netas', fmtRatioVal(r.margenBrutoPct, '%'), 'Rentabilidad directa tras costo'],
    ['Margen Operativo (NIF B-3)', 'Utilidad de Operación / Ventas Netas', fmtRatioVal(r.margenOperativoPct, '%'), 'Eficiencia operativa antes de RIF/ISR'],
    ['Margen Neto (NIF B-3)', 'Utilidad Neta / Ventas Netas', fmtRatioVal(r.margenNetoPct, '%'), 'Rendimiento final para socios'],
    ['Rendimiento s/Capital (ROE)', 'Utilidad Neta / Capital Contable', fmtRatioVal(r.roePct, '%'), 'Retorno patrimonial acumulado']
  ] as const).map(([name, formula, formatted, note]) => [
    xStr(name),
    xStr(formula),
    formatted === null ? xNum(r.capitalTrabajoNeto, true) : xStr(formatted, true),
    xStr(note)
  ]);

  return [
    [xStr(`${firmHeader} — RESUMEN EJECUTIVO DE CIERRE CONTABLE Y FISCAL`, true)],
    [xStr(`${company.name} | RFC: ${company.rfc} | ${cutoff}`, true)],
    [xStr(`Régimen: ${company.regimenFiscal} | C.P. ${company.codigoPostal} | Folio: DOSSIER-${year}-${String(period).padStart(2, '0')} | Cifras en MXN`)],
    ...(selectedSegmentLabel ? [[xStr(`Segmento de Negocio: ${selectedSegmentLabel} (Día 17: Cifras consolidadas a nivel RFC (no segmentables))`, true)]] : []),
    [],
    [xStr('INDICADORES FINANCIEROS Y FISCALES CLAVE', true)],
    [{ value: 'Indicador', fontWeight: 'bold' }, { value: 'Referencia', fontWeight: 'bold' }, { value: 'Importe MXN', fontWeight: 'bold', align: 'right' }],
    ...kpiRows,
    [],
    [xStr('INDICADORES Y RAZONES FINANCIERAS CLAVE (NIF A-3)', true)],
    [{ value: 'Razón Financiera', fontWeight: 'bold' }, { value: 'Fórmula', fontWeight: 'bold' }, { value: 'Resultado', fontWeight: 'bold', align: 'right' }, { value: 'Interpretación', fontWeight: 'bold' }],
    ...ratioRows,
    [],
    [xStr('NOTAS Y REVELACIONES DEL CONTADOR PÚBLICO', true)],
    [xStr(notes)],
    ...buildSignatureFooterRows(branding ?? {})
  ];
}
